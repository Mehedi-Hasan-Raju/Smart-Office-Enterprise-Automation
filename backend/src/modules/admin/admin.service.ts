import { Prisma, type UserStatus } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";

type Actor = { id: string; roles: string[] };
const isAdministrator = (actor: Actor) => actor.roles.some((role) => ["CEO", "ADMIN"].includes(role));

function assertAdministrator(actor: Actor) {
  if (!isAdministrator(actor)) throw new HttpError(403, "Administrator permission is required");
}

export async function listDepartments(actor: Actor) {
  if (!actor.roles.some((role) => ["CEO", "ADMIN", "HR_MANAGER"].includes(role))) {
    throw new HttpError(403, "Department access is not allowed");
  }
  return prisma.department.findMany({
    include: { company: true, _count: { select: { users: true, employees: true } } },
    orderBy: { name: "asc" },
  });
}

export async function createDepartment(input: { name: string; companyId?: string | null }, actor: Actor) {
  if (!actor.roles.some((role) => ["CEO", "ADMIN", "HR_MANAGER"].includes(role))) {
    throw new HttpError(403, "Department management permission is required");
  }
  return prisma.$transaction(async (tx) => {
    const department = await tx.department.create({ data: input });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "DEPARTMENT_CREATED", entityType: "Department", entityId: department.id },
    });
    return department;
  });
}

export async function updateDepartment(
  id: string,
  input: { name: string; companyId?: string | null },
  actor: Actor,
) {
  if (!actor.roles.some((role) => ["CEO", "ADMIN", "HR_MANAGER"].includes(role))) {
    throw new HttpError(403, "Department management permission is required");
  }
  return prisma.$transaction(async (tx) => {
    const department = await tx.department.update({ where: { id }, data: input });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "DEPARTMENT_UPDATED", entityType: "Department", entityId: id },
    });
    return department;
  });
}

export async function listCompanies(actor: Actor) {
  assertAdministrator(actor);
  return prisma.company.findMany({ include: { _count: { select: { departments: true } } }, orderBy: { name: "asc" } });
}

export async function createCompany(input: { name: string; currency: string }, actor: Actor) {
  assertAdministrator(actor);
  return prisma.$transaction(async (tx) => {
    const company = await tx.company.create({ data: input });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "COMPANY_CREATED", entityType: "Company", entityId: company.id },
    });
    return company;
  });
}

export async function updateCompany(id: string, input: { name?: string; currency?: string }, actor: Actor) {
  assertAdministrator(actor);
  return prisma.$transaction(async (tx) => {
    const company = await tx.company.update({ where: { id }, data: input });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "COMPANY_UPDATED", entityType: "Company", entityId: id },
    });
    return company;
  });
}

export async function listUsers(actor: Actor) {
  assertAdministrator(actor);
  return prisma.user.findMany({
    select: {
      id: true,
      name: true,
      email: true,
      status: true,
      department: { select: { id: true, name: true } },
      roles: { select: { role: { select: { id: true, name: true } } } },
      createdAt: true,
    },
    orderBy: { createdAt: "desc" },
    take: 200,
  });
}

export async function updateUserStatus(id: string, status: UserStatus, actor: Actor) {
  assertAdministrator(actor);
  if (id === actor.id && status !== "ACTIVE") throw new HttpError(400, "You cannot deactivate your own account");
  return prisma.$transaction(async (tx) => {
    const user = await tx.user.update({
      where: { id },
      data: { status },
      select: { id: true, name: true, email: true, status: true },
    });
    if (status !== "ACTIVE") {
      await tx.refreshToken.updateMany({ where: { userId: id, revokedAt: null }, data: { revokedAt: new Date() } });
    }
    await tx.auditLog.create({
      data: { actorId: actor.id, action: `USER_STATUS_${status}`, entityType: "User", entityId: id },
    });
    return user;
  });
}

export async function listRoles(actor: Actor) {
  assertAdministrator(actor);
  return prisma.role.findMany({
    include: { permissions: { include: { permission: true } }, _count: { select: { users: true } } },
    orderBy: { name: "asc" },
  });
}

export async function listPermissions(actor: Actor) {
  assertAdministrator(actor);
  return prisma.permission.findMany({ orderBy: { key: "asc" } });
}

async function getApprovedPermissionChange(
  tx: Prisma.TransactionClient,
  approvalId: string,
  entityType: "Role" | "User",
  entityId: string,
  actor: Actor,
) {
  const approval = await tx.approvalRequest.findFirst({
    where: {
      id: approvalId,
      requestType: "PERMISSION_CHANGE",
      relatedEntityType: entityType,
      relatedEntityId: entityId,
      status: "APPROVED",
      appliedAt: null,
      requestedBy: { not: actor.id },
    },
  });
  if (!approval) throw new HttpError(409, "A distinct, approved, unused permission-change request is required");
  return approval;
}

export async function replaceRolePermissions(
  roleId: string,
  input: { permissionIds: string[]; approvalId: string },
  actor: Actor,
) {
  assertAdministrator(actor);
  const permissionIds = [...new Set(input.permissionIds)];
  return prisma.$transaction(async (tx) => {
    const role = await tx.role.findUnique({ where: { id: roleId }, select: { id: true } });
    if (!role) throw new HttpError(404, "Role not found");
    const approval = await getApprovedPermissionChange(tx, input.approvalId, "Role", roleId, actor);
    const count = await tx.permission.count({ where: { id: { in: permissionIds } } });
    if (count !== permissionIds.length) throw new HttpError(400, "One or more permission IDs are invalid");
    await tx.rolePermission.deleteMany({ where: { roleId } });
    if (permissionIds.length > 0) {
      await tx.rolePermission.createMany({ data: permissionIds.map((permissionId) => ({ roleId, permissionId })) });
    }
    await tx.approvalRequest.update({ where: { id: approval.id }, data: { appliedAt: new Date() } });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "ROLE_PERMISSIONS_REPLACED",
        entityType: "Role",
        entityId: roleId,
        metadata: { approvalId: approval.id, permissionIds },
      },
    });
    return tx.role.findUniqueOrThrow({
      where: { id: roleId },
      include: { permissions: { include: { permission: true } } },
    });
  });
}

export async function assignUserRole(
  userId: string,
  roleId: string,
  approvalId: string,
  actor: Actor,
) {
  assertAdministrator(actor);
  if (userId === actor.id) throw new HttpError(403, "You cannot change your own roles");
  return prisma.$transaction(async (tx) => {
    const [user, role] = await Promise.all([
      tx.user.findUnique({ where: { id: userId }, select: { id: true } }),
      tx.role.findUnique({ where: { id: roleId }, select: { id: true, name: true } }),
    ]);
    if (!user || !role) throw new HttpError(404, "User or role not found");
    const approval = await getApprovedPermissionChange(tx, approvalId, "User", userId, actor);
    if (!approval.title.toLowerCase().includes(role.name.toLowerCase())) {
      throw new HttpError(409, "The approved request does not match the requested role assignment");
    }
    await tx.userRole.create({ data: { userId, roleId } });
    await tx.approvalRequest.update({ where: { id: approval.id }, data: { appliedAt: new Date() } });
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: "USER_ROLE_ASSIGNED",
        entityType: "User",
        entityId: userId,
        metadata: { roleId, roleName: role.name, approvalId: approval.id },
      },
    });
    return { userId, role };
  });
}

export async function listAuditLogs(actor: Actor, take: number) {
  if (!isAdministrator(actor)) throw new HttpError(403, "Audit access is not allowed");
  if (!Number.isInteger(take) || take < 1 || take > 200) throw new HttpError(400, "Invalid audit page size");
  return prisma.auditLog.findMany({
    orderBy: { createdAt: "desc" },
    take,
  });
}

export async function listAgents(actor: Actor) {
  assertAdministrator(actor);
  return prisma.agent.findMany({
    include: { tools: { orderBy: { name: "asc" } } },
    orderBy: { name: "asc" },
  });
}

export async function createAgent(
  input: { name: string; description?: string; systemPrompt: string },
  actor: Actor,
) {
  assertAdministrator(actor);
  return prisma.$transaction(async (tx) => {
    const agent = await tx.agent.create({ data: input });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "AGENT_CREATED", entityType: "Agent", entityId: agent.id },
    });
    return agent;
  });
}

export async function updateAgent(
  id: string,
  input: { description?: string | null; systemPrompt?: string; isActive?: boolean },
  actor: Actor,
) {
  assertAdministrator(actor);
  return prisma.$transaction(async (tx) => {
    const agent = await tx.agent.update({ where: { id }, data: input });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "AGENT_UPDATED", entityType: "Agent", entityId: id },
    });
    return agent;
  });
}

export async function upsertAgentTool(
  agentId: string,
  name: string,
  input: { permissionKey: string; inputSchema: Record<string, Prisma.JsonValue>; isActive: boolean },
  actor: Actor,
) {
  assertAdministrator(actor);
  const permission = await prisma.permission.findUnique({ where: { key: input.permissionKey }, select: { key: true } });
  if (!permission) throw new HttpError(400, "Agent tool must reference a registered permission");
  return prisma.$transaction(async (tx) => {
    const tool = await tx.agentTool.upsert({
      where: { agentId_name: { agentId, name } },
      create: {
        agentId,
        name,
        permissionKey: input.permissionKey,
        inputSchema: input.inputSchema as Prisma.InputJsonValue,
        isActive: input.isActive,
      },
      update: {
        permissionKey: input.permissionKey,
        inputSchema: input.inputSchema as Prisma.InputJsonValue,
        isActive: input.isActive,
      },
    });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "AGENT_TOOL_CONFIGURED", entityType: "AgentTool", entityId: tool.id },
    });
    return tool;
  });
}

export async function deleteAgentTool(agentId: string, name: string, actor: Actor) {
  assertAdministrator(actor);
  await prisma.$transaction(async (tx) => {
    const tool = await tx.agentTool.findUnique({ where: { agentId_name: { agentId, name } } });
    if (!tool) throw new HttpError(404, "Agent tool not found");
    await tx.agentTool.delete({ where: { id: tool.id } });
    await tx.auditLog.create({
      data: { actorId: actor.id, action: "AGENT_TOOL_DELETED", entityType: "AgentTool", entityId: tool.id },
    });
  });
  return { agentId, name, deleted: true };
}
