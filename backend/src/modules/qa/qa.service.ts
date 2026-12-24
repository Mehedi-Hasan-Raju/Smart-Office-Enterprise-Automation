import type { BugStatus, Prisma } from "@prisma/client";
import { prisma } from "../../config/database";
import { HttpError } from "../../shared/http-error";

type Actor = { id: string; roles: string[] };
const executiveRoles = ["CEO", "ADMIN"];
const qaRoles = ["CEO", "ADMIN", "QA_ENGINEER"];
const managerRoles = ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD"];

function isExecutive(actor: Actor) {
  return actor.roles.some((role) => executiveRoles.includes(role));
}

async function assertProjectAccess(projectId: string, actor: Actor) {
  if (isExecutive(actor)) return;
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId: actor.id } },
    select: { projectId: true },
  });
  if (!member) throw new HttpError(404, "Project not found");
}

async function assertQA(actor: Actor) {
  if (!actor.roles.some((role) => qaRoles.includes(role))) {
    throw new HttpError(403, "QA engineer permissions are required");
  }
}

export async function listTestCases(actor: Actor, projectId?: string) {
  const where: Prisma.TestCaseWhereInput = {
    ...(projectId ? { projectId } : {}),
    ...(isExecutive(actor) ? {} : { project: { members: { some: { userId: actor.id } } } }),
  };
  return prisma.testCase.findMany({
    where,
    include: { task: { select: { id: true, title: true, status: true } } },
    orderBy: { updatedAt: "desc" },
  });
}

export async function createTestCase(input: {
  projectId: string;
  taskId?: string | null;
  title: string;
  preconditions?: string | null;
  steps: string[];
  expectedResult: string;
}, actor: Actor) {
  if (!actor.roles.some((role) => [...qaRoles, "PROJECT_MANAGER", "TEAM_LEAD"].includes(role))) {
    throw new HttpError(403, "QA or project management permissions are required");
  }
  await assertProjectAccess(input.projectId, actor);
  if (input.taskId) {
    const task = await prisma.task.findFirst({
      where: { id: input.taskId, projectId: input.projectId },
      select: { id: true },
    });
    if (!task) throw new HttpError(400, "The test case task must belong to its project");
  }
  return prisma.testCase.create({ data: { ...input, createdById: actor.id } });
}

export async function updateTestCase(id: string, data: Prisma.TestCaseUncheckedUpdateInput, actor: Actor) {
  const testCase = await prisma.testCase.findUnique({ where: { id }, select: { projectId: true } });
  if (!testCase) throw new HttpError(404, "Test case not found");
  await assertProjectAccess(testCase.projectId, actor);
  if (!actor.roles.some((role) => [...qaRoles, "PROJECT_MANAGER", "TEAM_LEAD"].includes(role))) {
    throw new HttpError(403, "QA or project management permissions are required");
  }
  return prisma.testCase.update({ where: { id }, data });
}

export async function listTestRuns(actor: Actor, projectId?: string) {
  return prisma.testRun.findMany({
    where: {
      ...(projectId ? { projectId } : {}),
      ...(isExecutive(actor) ? {} : { project: { members: { some: { userId: actor.id } } } }),
    },
    include: { results: { include: { testCase: { select: { id: true, title: true } } } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function createTestRun(projectId: string, name: string, actor: Actor) {
  await assertQA(actor);
  await assertProjectAccess(projectId, actor);
  return prisma.testRun.create({
    data: { projectId, name, status: "RUNNING", executedById: actor.id, startedAt: new Date() },
  });
}

export async function submitTestResult(input: {
  testCaseId: string;
  status: "PASS" | "FAIL" | "BLOCKED" | "SKIPPED";
  notes?: string;
  bugTitle?: string;
  bugDescription?: string;
  severity?: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}, runId: string, actor: Actor) {
  await assertQA(actor);
  const run = await prisma.testRun.findUnique({ where: { id: runId } });
  if (!run) throw new HttpError(404, "Test run not found");
  await assertProjectAccess(run.projectId, actor);
  if (run.status !== "RUNNING") throw new HttpError(409, "Test run is not active");
  const testCase = await prisma.testCase.findFirst({
    where: { id: input.testCaseId, projectId: run.projectId, status: "ACTIVE" },
  });
  if (!testCase) throw new HttpError(400, "An active test case in this project is required");

  return prisma.$transaction(async (tx) => {
    const result = await tx.testResult.create({
      data: { testRunId: runId, testCaseId: input.testCaseId, status: input.status, notes: input.notes },
    });
    if (input.status === "FAIL") {
      if (!input.bugTitle) throw new HttpError(400, "A bug title is required for a failed test");
      const bug = await tx.bug.create({
        data: {
          projectId: run.projectId,
          taskId: testCase.taskId,
          title: input.bugTitle!,
          description: input.bugDescription ?? input.notes,
          severity: input.severity ?? "MEDIUM",
        },
      });
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          action: "BUG_CREATED_FROM_TEST",
          entityType: "Bug",
          entityId: bug.id,
          metadata: { taskId: testCase.taskId, testRunId: runId },
        },
      });
      if (testCase.taskId) {
        await tx.task.updateMany({
          where: { id: testCase.taskId, status: "QA_TESTING" },
          data: { status: "BUG_REPORTED" },
        });
        await tx.auditLog.create({
          data: {
            actorId: actor.id,
            action: "BUG_REPORTED",
            entityType: "Bug",
            entityId: bug.id,
            metadata: { taskId: testCase.taskId, testRunId: runId },
          },
        });
      }
    }
    return result;
  });
}

export async function completeTestRun(id: string, actor: Actor) {
  await assertQA(actor);
  return prisma.$transaction(async (tx) => {
    const run = await tx.testRun.findUnique({
      where: { id },
      include: { project: { select: { id: true } } },
    });
    if (!run) throw new HttpError(404, "Test run not found");
    await assertProjectAccess(run.projectId, actor);
    if (run.status !== "RUNNING") throw new HttpError(409, "Test run is not active");

    const testCases = await tx.testCase.findMany({
      where: { projectId: run.projectId, status: "ACTIVE" },
      select: { id: true, taskId: true },
    });
    if (testCases.length === 0) throw new HttpError(409, "Add at least one active test case before completing a run");
    const results = await tx.testResult.findMany({
      where: { testRunId: id },
      select: { testCaseId: true, status: true },
    });
    const resultIds = new Set(results.map((result) => result.testCaseId));
    if (testCases.some((testCase) => !resultIds.has(testCase.id))) {
      throw new HttpError(409, "Every active test case must have a result before completing the run");
    }

    const failed = results.some((result) => ["FAIL", "BLOCKED"].includes(result.status));
    const status = failed ? "FAILED" : "PASSED";
    await tx.testRun.update({ where: { id }, data: { status, completedAt: new Date() } });
    if (!failed) {
      const taskIds = [...new Set(testCases.flatMap((testCase) => testCase.taskId ? [testCase.taskId] : []))];
      for (const taskId of taskIds) {
        const transition = await tx.task.updateMany({
          where: { id: taskId, status: "QA_TESTING" },
          data: { status: "QA_APPROVED" },
        });
        if (transition.count === 1) {
          await tx.auditLog.create({
            data: {
              actorId: actor.id,
              action: "TASK_STATUS_QA_APPROVED",
              entityType: "Task",
              entityId: taskId,
              metadata: { testRunId: id },
            },
          });
        }
      }
    }
    return tx.testRun.findUniqueOrThrow({ where: { id }, include: { results: true } });
  });
}

export async function listBugs(actor: Actor, projectId?: string) {
  return prisma.bug.findMany({
    where: {
      ...(projectId ? { projectId } : {}),
      ...(isExecutive(actor) ? {} : { project: { members: { some: { userId: actor.id } } } }),
    },
    include: { task: { select: { id: true, title: true, status: true } } },
    orderBy: { createdAt: "desc" },
  });
}

export async function createBug(input: {
  projectId: string;
  taskId?: string;
  title: string;
  description?: string;
  severity: "LOW" | "MEDIUM" | "HIGH" | "CRITICAL";
}, actor: Actor) {
  await assertQA(actor);
  await assertProjectAccess(input.projectId, actor);
  if (input.taskId) {
    const task = await prisma.task.findFirst({
      where: { id: input.taskId, projectId: input.projectId },
      select: { id: true },
    });
    if (!task) throw new HttpError(400, "The bug task must belong to its project");
  }
  return prisma.bug.create({ data: input });
}

export async function updateBug(id: string, status: BugStatus, comment: string | undefined, actor: Actor) {
  const bug = await prisma.bug.findUnique({ where: { id } });
  if (!bug) throw new HttpError(404, "Bug not found");
  await assertProjectAccess(bug.projectId, actor);
  const allowed: Record<string, { from: string[]; roles: string[] }> = {
    TRIAGED: { from: ["OPEN"], roles: ["CEO", "ADMIN", "QA_ENGINEER", "PROJECT_MANAGER", "TEAM_LEAD"] },
    IN_PROGRESS: { from: ["TRIAGED"], roles: ["CEO", "ADMIN", "DEVELOPER", "TEAM_LEAD"] },
    FIXED: { from: ["IN_PROGRESS"], roles: ["CEO", "ADMIN", "DEVELOPER"] },
    VERIFIED: { from: ["FIXED"], roles: ["CEO", "ADMIN", "QA_ENGINEER"] },
    CLOSED: { from: ["VERIFIED"], roles: ["CEO", "ADMIN", "QA_ENGINEER", "PROJECT_MANAGER"] },
  };
  const transition = allowed[status];
  if (!transition || !transition.from.includes(bug.status) || !actor.roles.some((role) => transition.roles.includes(role))) {
    throw new HttpError(409, `Bug cannot transition from ${bug.status} to ${status}`);
  }
  return prisma.$transaction(async (tx) => {
    const changed = await tx.bug.updateMany({
      where: { id, status: bug.status },
      data: { status },
    });
    if (changed.count !== 1) throw new HttpError(409, "Bug status changed while this update was being applied");
    await tx.auditLog.create({
      data: {
        actorId: actor.id,
        action: `BUG_${status}`,
        entityType: "Bug",
        entityId: id,
        metadata: { comment },
      },
    });
    return tx.bug.findUniqueOrThrow({ where: { id } });
  });
}
