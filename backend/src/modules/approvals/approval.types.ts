import type { ApprovalStatus, ApprovalType } from "@prisma/client";

export type CreateApprovalInput = {
  title: string;
  description?: string;
  requestType: ApprovalType;
  relatedEntityType?: string;
  relatedEntityId?: string;
};

export type ApprovalDecision = { status: Exclude<ApprovalStatus, "PENDING">; comment?: string };
