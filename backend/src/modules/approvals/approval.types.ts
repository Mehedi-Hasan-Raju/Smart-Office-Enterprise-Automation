import type { ApprovalStatus, ApprovalType, Prisma } from "@prisma/client";

export type CreateApprovalInput = {
  title: string;
  description?: string;
  requestType: ApprovalType;
  relatedEntityType?: string;
  relatedEntityId?: string;
  requestData?: Prisma.InputJsonValue;
};

export type ApprovalDecision = { status: Exclude<ApprovalStatus, "PENDING">; comment?: string };
