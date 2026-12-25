import type { TaskStatus } from "@prisma/client";
import { HttpError } from "../../shared/http-error";

type WorkflowActor = { id: string; roles: string[] };

const transitions: Partial<Record<TaskStatus, TaskStatus[]>> = {
  ASSIGNED: ["TODO"],
  IN_PROGRESS: ["ASSIGNED", "BLOCKED", "REVIEW", "REJECTED", "BUG_REPORTED", "REOPENED"],
  BLOCKED: ["IN_PROGRESS"],
  REVIEW: ["IN_PROGRESS"],
  REJECTED: ["REVIEW"],
  QA_PENDING: ["REVIEW"],
  QA_TESTING: ["QA_PENDING"],
  BUG_REPORTED: ["QA_TESTING"],
  REOPENED: ["BUG_REPORTED"],
  QA_APPROVED: ["QA_TESTING"],
  COMPLETED: ["QA_APPROVED"],
  CANCELLED: [
    "TODO", "ASSIGNED", "IN_PROGRESS", "BLOCKED", "REVIEW", "REJECTED",
    "QA_PENDING", "QA_TESTING", "BUG_REPORTED", "REOPENED", "QA_APPROVED",
  ],
};

const managerRoles = ["CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD"];

export function assertTaskTransition(
  current: TaskStatus,
  next: TaskStatus,
  assigneeId: string | null,
  actor: WorkflowActor,
): void {
  if (!transitions[next]?.includes(current)) {
    throw new HttpError(409, `Task cannot transition from ${current} to ${next}`);
  }

  const isAssignee = assigneeId === actor.id;
  const hasRole = (...roles: string[]) => actor.roles.some((role) => roles.includes(role));

  if (next === "ASSIGNED" && !hasRole(...managerRoles)) {
    throw new HttpError(403, "Only a project manager or team lead can assign tasks");
  }
  if (next === "IN_PROGRESS" && current === "REVIEW") {
    if ((!isAssignee || !hasRole("DEVELOPER"))
      && !hasRole("TEAM_LEAD", "PROJECT_MANAGER", "ADMIN")) {
      throw new HttpError(403, "Only the assigned developer or a reviewer can return this task to in progress");
    }
  } else if (next === "IN_PROGRESS" && (!isAssignee || !hasRole("DEVELOPER"))) {
    throw new HttpError(403, "Only the assigned developer can update this task");
  }
  if (["BLOCKED", "REVIEW", "REOPENED"].includes(next)
    && (!isAssignee || !hasRole("DEVELOPER"))) {
    throw new HttpError(403, "Only the assigned developer can update this task");
  }
  if (["REJECTED", "QA_PENDING"].includes(next) && !hasRole("TEAM_LEAD", "PROJECT_MANAGER", "ADMIN")) {
    throw new HttpError(403, "Only a team lead or project manager can review this task");
  }
  if (["QA_TESTING", "BUG_REPORTED", "QA_APPROVED"].includes(next) && !hasRole("QA_ENGINEER")) {
    throw new HttpError(403, "Only a QA engineer can update the QA state");
  }
  if (next === "COMPLETED" && !hasRole("CEO", "ADMIN", "PROJECT_MANAGER")) {
    throw new HttpError(403, "Only an authorized release approver can complete this task");
  }
  if (next === "CANCELLED" && !hasRole("CEO", "ADMIN", "PROJECT_MANAGER")) {
    throw new HttpError(403, "Only a project manager or administrator can cancel this task");
  }
}
