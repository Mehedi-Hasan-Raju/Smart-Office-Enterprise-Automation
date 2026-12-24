import type { Prisma } from "@prisma/client";
import { prisma } from "../../config/database";

type Actor = { id: string; roles: string[] };

export async function getOverview(actor: Actor) {
  const executive = actor.roles.some((role) => ["CEO", "ADMIN"].includes(role));
  const finance = actor.roles.includes("FINANCE_MANAGER");
  const hr = actor.roles.includes("HR_MANAGER");
  const qa = actor.roles.includes("QA_ENGINEER");
  const developer = actor.roles.includes("DEVELOPER");
  const projectManager = actor.roles.some((role) => ["PROJECT_MANAGER", "TEAM_LEAD"].includes(role));
  const canSeeProjects = executive || finance || projectManager || developer || qa;

  const projectWhere: Prisma.ProjectWhereInput | undefined = executive || finance
    ? undefined
    : { members: { some: { userId: actor.id } } };
  const [projects, employees, visibleProjects] = await Promise.all([
    canSeeProjects ? prisma.project.count({ where: { ...projectWhere, status: "ACTIVE" } }) : null,
    executive || hr ? prisma.employee.count({ where: { employmentStatus: "ACTIVE" } }) : null,
    canSeeProjects ? prisma.project.findMany({ where: projectWhere, select: { id: true } }) : [],
  ]);
  const visibleProjectIds = visibleProjects.map(({ id }) => id);
  let taskWhere: Prisma.TaskWhereInput | undefined;
  if (executive) {
    taskWhere = {};
  } else if (projectManager) {
    taskWhere = { project: { members: { some: { userId: actor.id } } } };
  } else if (developer) {
    taskWhere = { assigneeId: actor.id };
  } else if (qa) {
    taskWhere = {
      project: { members: { some: { userId: actor.id } } },
      status: { in: ["QA_PENDING", "QA_TESTING", "BUG_REPORTED", "QA_APPROVED"] },
    };
  }

  const approvalsWhere: Prisma.ApprovalRequestWhereInput = executive
    ? { status: "PENDING" }
    : { status: "PENDING", OR: [{ requestedBy: actor.id }, { requiredRole: { in: actor.roles } }] };
  const [completedTasks, openTasks, pendingApprovals, openBugs] = await Promise.all([
    taskWhere ? prisma.task.count({ where: { ...taskWhere, status: "COMPLETED" } }) : null,
    taskWhere ? prisma.task.count({ where: { ...taskWhere, status: { notIn: ["COMPLETED", "CANCELLED"] } } }) : null,
    prisma.approvalRequest.count({ where: approvalsWhere }),
    executive || qa || projectManager
      ? prisma.bug.count({
          where: {
            status: "OPEN",
            ...(executive ? {} : { projectId: { in: visibleProjectIds } }),
          },
        })
      : null,
  ]);

  return { projects, employees, completedTasks, openTasks, pendingApprovals, openBugs };
}
