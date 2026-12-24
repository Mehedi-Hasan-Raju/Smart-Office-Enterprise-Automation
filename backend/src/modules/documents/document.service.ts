import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";

type Actor = { id: string; roles: string[] };
const isAdministrator = (actor: Actor) => actor.roles.some((role) => ["CEO", "ADMIN"].includes(role));

async function accessibleProjectIds(actor: Actor) {
  if (isAdministrator(actor)) return undefined;
  const memberships = await prisma.projectMember.findMany({
    where: { userId: actor.id },
    select: { projectId: true },
  });
  return memberships.map(({ projectId }) => projectId);
}

async function assertProjectAccess(projectId: string, actor: Actor) {
  if (isAdministrator(actor)) return;
  const membership = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: actor.id } },
    select: { projectId: true },
  });
  if (!membership) throw new HttpError(404, "Project not found");
}

async function accessibleDocumentWhere(actor: Actor): Promise<Prisma.DocumentWhereInput> {
  if (isAdministrator(actor)) return {};
  const projectIds = await accessibleProjectIds(actor);
  return {
    OR: [
      { createdById: actor.id, projectId: null },
      ...(projectIds?.length ? [{ projectId: { in: projectIds } }] : []),
    ],
  };
}

export async function listDocuments(actor: Actor) {
  return prisma.document.findMany({
    where: await accessibleDocumentWhere(actor),
    select: {
      id: true,
      title: true,
      source: true,
      projectId: true,
      createdById: true,
      createdAt: true,
      updatedAt: true,
      createdBy: { select: { id: true, name: true } },
    },
    orderBy: { updatedAt: "desc" },
    take: 100,
  });
}

export async function createDocument(input: {
  title: string;
  content: string;
  source?: string;
  projectId?: string;
}, actor: Actor) {
  if (input.projectId) await assertProjectAccess(input.projectId, actor);
  const chunks: string[] = [];
  for (let start = 0; start < input.content.length; start += 1800) {
    chunks.push(input.content.slice(start, start + 1800));
  }
  return prisma.$transaction(async (tx) => {
    const document = await tx.document.create({
      data: {
        title: input.title,
        content: input.content,
        source: input.source,
        projectId: input.projectId,
        createdById: actor.id,
        chunks: { create: chunks.map((content, chunkIndex) => ({ content, chunkIndex })) },
      },
      include: { _count: { select: { chunks: true } } },
    });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "DOCUMENT_CREATED", entityType: "Document", entityId: document.id },
    });
    return document;
  });
}

export async function getDocument(id: string, actor: Actor) {
  const document = await prisma.document.findFirst({
    where: { id, ...(await accessibleDocumentWhere(actor)) },
    include: { chunks: { orderBy: { chunkIndex: "asc" } } },
  });
  if (!document) throw new HttpError(404, "Document not found");
  return document;
}

export async function searchDocuments(
  input: { query: string; projectId?: string; take: number },
  actor: Actor,
) {
  if (input.projectId) await assertProjectAccess(input.projectId, actor);
  const terms = [...new Set(input.query.toLowerCase().split(/\s+/).filter((term) => term.length >= 2))].slice(0, 10);
  if (terms.length === 0) throw new HttpError(400, "Search query must contain at least one term with two characters");
  const scope = await accessibleDocumentWhere(actor);
  const documents = await prisma.documentChunk.findMany({
    where: {
      document: {
        ...scope,
        ...(input.projectId ? { projectId: input.projectId } : {}),
      },
      OR: terms.map((term) => ({ content: { contains: term, mode: "insensitive" } })),
    },
    select: {
      content: true,
      chunkIndex: true,
      document: { select: { id: true, title: true, source: true, projectId: true } },
    },
    take: input.take,
    orderBy: [{ documentId: "asc" }, { chunkIndex: "asc" }],
  });
  return documents.map((chunk) => ({ ...chunk.document, chunkIndex: chunk.chunkIndex, excerpt: chunk.content }));
}

export async function deleteDocument(id: string, actor: Actor) {
  const document = await prisma.document.findFirst({
    where: { id, ...(await accessibleDocumentWhere(actor)) },
    select: { id: true, createdById: true },
  });
  if (!document) throw new HttpError(404, "Document not found");
  if (document.createdById !== actor.id && !isAdministrator(actor)) {
    throw new HttpError(403, "Only the document creator or an administrator can delete this document");
  }
  await prisma.$transaction([
    prisma.auditLog.create({
      data: { actorId: actor.id, action: "DOCUMENT_DELETED", entityType: "Document", entityId: id },
    }),
    prisma.document.delete({ where: { id } }),
  ]);
  return { id, deleted: true };
}
