import { Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";
import { recordWorkflowEvent } from "../../shared/workflow-events";
import type { CreateProjectInput } from "./project.types";

type Actor = { id: string; roles: string[] };

function isElevated(actor: Actor): boolean {
  return actor.roles.some((role) => ["CEO", "ADMIN", "FINANCE_MANAGER"].includes(role));
}

const projectInclude = {
  _count: { select: { tasks: true, members: true, milestones: true } },
  members: { include: { user: { select: { id: true, name: true } } } },
};

export async function listProjects(actor: Actor) {
  const projects = await prisma.project.findMany({
    where: isElevated(actor) ? undefined : { members: { some: { userId: actor.id } } },
    include: projectInclude,
    orderBy: { updatedAt: "desc" },
  });
  return actor.roles.some((role) => ["CEO", "ADMIN", "FINANCE_MANAGER", "PROJECT_MANAGER"].includes(role))
    ? projects
    : projects.map((project) => ({ ...project, budget: null }));
}

export async function createProject(input: CreateProjectInput, actor: Actor) {
  const { memberIds = [], milestones = [], ...projectData } = input;
  const members = [...new Set([actor.id, ...memberIds])];
  const activeUsers = await prisma.user.count({
    where: { id: { in: members }, status: "ACTIVE" },
  });
  if (activeUsers !== members.length) {
    throw new HttpError(400, "Every project member must be an active user");
  }

  if (input.sourceKey) {
    const existing = await prisma.project.findUnique({
      where: { sourceKey: input.sourceKey },
      include: { members: { select: { userId: true } }, milestones: true },
    });
    if (existing) {
      if (existing.code !== input.code || existing.name !== input.name || !existing.members.some(({ userId }) => userId === actor.id)) {
        throw new HttpError(409, "Project idempotency key was already used for a different project");
      }
      return existing;
    }
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const project = await tx.project.create({
        data: {
          ...projectData,
          members: { create: members.map((userId) => ({ userId })) },
          ...(milestones.length > 0 ? { milestones: { create: milestones } } : {}),
        },
        include: { milestones: true },
      });
      const audit = await tx.auditLog.create({
        data: { actorId: actor.id, action: "PROJECT_CREATED", entityType: "Project", entityId: project.id },
      });
      await recordWorkflowEvent(tx, {
        eventType: "PROJECT_CREATED",
        idempotencyKey: `audit:${audit.id}`,
        payload: {
          userId: actor.id,
          projectId: project.id,
          entityType: "Project",
          entityId: project.id,
          title: "Project created",
          notificationBody: `${project.name} was created.`,
        },
      });
      return project;
    });
  } catch (error) {
    if (input.sourceKey && error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
      const raced = await prisma.project.findUnique({
        where: { sourceKey: input.sourceKey },
        include: { members: { select: { userId: true } }, milestones: true },
      });
      if (raced && raced.code === input.code && raced.name === input.name && raced.members.some(({ userId }) => userId === actor.id)) {
        return raced;
      }
      if (raced) throw new HttpError(409, "Project idempotency key was already used for a different project");
    }
    throw error;
  }
}

export async function getProject(id: string, actor: Actor) {
  const canManageTeam = actor.roles.some((role) => [
    "CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD",
  ].includes(role));
  const project = await prisma.project.findUnique({
    where: { id },
    include: {
      members: { include: { user: { select: { id: true, name: true } } } },
      milestones: true,
    },
  });
  if (!project) return null;
  if (!isElevated(actor) && !project.members.some(({ userId }) => userId === actor.id)) return null;
  const taskScope: Prisma.TaskWhereInput | undefined = canManageTeam
    ? { projectId: id }
    : actor.roles.includes("DEVELOPER")
      ? { projectId: id, assigneeId: actor.id }
      : actor.roles.includes("QA_ENGINEER")
        ? { projectId: id, status: { in: ["QA_PENDING", "QA_TESTING", "BUG_REPORTED", "QA_APPROVED"] } }
        : undefined;
  const tasks = taskScope
    ? await prisma.task.findMany({
        where: taskScope,
        include: { assignee: { select: { id: true, name: true } } },
      })
    : [];
  const result = { ...project, tasks };
  return actor.roles.some((role) => ["CEO", "ADMIN", "FINANCE_MANAGER", "PROJECT_MANAGER"].includes(role))
    ? result
    : { ...result, budget: null };
}

export async function updateProject(id: string, data: Prisma.ProjectUncheckedUpdateInput, actor: Actor) {
  const project = await getProject(id, actor);
  if (!project) throw new HttpError(404, "Project not found");
  if (typeof data.status === "string" && data.status !== project.status) {
    const allowedTransitions: Record<string, string[]> = {
      PLANNING: ["ACTIVE", "CANCELLED"],
      ACTIVE: ["ON_HOLD", "COMPLETED", "CANCELLED"],
      ON_HOLD: ["ACTIVE", "CANCELLED"],
      COMPLETED: [],
      CANCELLED: [],
    };
    if (!allowedTransitions[project.status]?.includes(data.status)) {
      throw new HttpError(409, `Project cannot transition from ${project.status} to ${data.status}`);
    }
  }
  if (data.status === "COMPLETED") {
    const releaseApproval = await prisma.approvalRequest.findFirst({
      where: {
        requestType: "RELEASE",
        status: "APPROVED",
        OR: [
          { relatedEntityType: "Project", relatedEntityId: id },
          {
            relatedEntityType: "WorkflowRun",
            AND: [
              { requestData: { path: ["releaseScope"], equals: "PROJECT" } },
              { requestData: { path: ["projectId"], equals: id } },
            ],
          },
        ],
      },
      select: { id: true },
    });
    if (!releaseApproval) throw new HttpError(409, "An approved release request is required before completing a project");
  }
  if (data.status === "ACTIVE" && project.status === "PLANNING") {
    const projectApproval = await prisma.approvalRequest.findFirst({
      where: {
        requestType: "PROJECT",
        status: "APPROVED",
        OR: [
          { relatedEntityType: "Project", relatedEntityId: id },
          { relatedEntityType: "WorkflowRun", requestData: { path: ["projectId"], equals: id } },
        ],
      },
      select: { id: true },
    });
    if (!projectApproval) throw new HttpError(409, "An approved project request is required before activating this project");
  }
  return prisma.$transaction(async (tx) => {
    const updated = await tx.project.update({ where: { id }, data });
    const audit = await tx.auditLog.create({
      data: { actorId: actor.id, action: "PROJECT_UPDATED", entityType: "Project", entityId: id },
    });
    await recordWorkflowEvent(tx, {
      eventType: typeof data.status === "string" ? `PROJECT_STATUS_${data.status}` : "PROJECT_UPDATED",
      idempotencyKey: `audit:${audit.id}`,
      payload: {
        userId: actor.id,
        projectId: id,
        entityType: "Project",
        entityId: id,
        title: "Project updated",
        notificationBody: `${project.name} was updated.`,
      },
    });
    return updated;
  });
}
