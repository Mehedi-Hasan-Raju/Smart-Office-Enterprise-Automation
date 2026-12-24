-- CreateEnum
CREATE TYPE "ApprovalType" AS ENUM ('PROJECT', 'BUDGET', 'RESOURCE_ALLOCATION', 'LEAVE', 'RECRUITMENT', 'TASK_REVIEW', 'RELEASE', 'PERMISSION_CHANGE', 'GENERAL');

-- AlterEnum
BEGIN;
CREATE TYPE "TaskStatus_new" AS ENUM ('TODO', 'ASSIGNED', 'IN_PROGRESS', 'BLOCKED', 'REVIEW', 'REJECTED', 'QA_PENDING', 'QA_TESTING', 'BUG_REPORTED', 'REOPENED', 'QA_APPROVED', 'COMPLETED', 'CANCELLED');
ALTER TABLE "Task" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "Task" ALTER COLUMN "status" TYPE "TaskStatus_new" USING (
    CASE "status"::text
        WHEN 'IN_REVIEW' THEN 'REVIEW'
        WHEN 'DONE' THEN 'COMPLETED'
        ELSE "status"::text
    END
)::"TaskStatus_new";
ALTER TYPE "TaskStatus" RENAME TO "TaskStatus_old";
ALTER TYPE "TaskStatus_new" RENAME TO "TaskStatus";
DROP TYPE "TaskStatus_old";
ALTER TABLE "Task" ALTER COLUMN "status" SET DEFAULT 'TODO';
COMMIT;

-- AlterTable
ALTER TABLE "ApprovalRequest" ADD COLUMN "relatedEntityId" TEXT,
ADD COLUMN "relatedEntityType" TEXT,
ADD COLUMN "requestType" "ApprovalType" NOT NULL DEFAULT 'GENERAL',
ADD COLUMN "requiredRole" TEXT NOT NULL DEFAULT 'ADMIN';

-- CreateTable
CREATE TABLE "ApprovalAction" (
    "id" TEXT NOT NULL,
    "approvalId" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "decision" "ApprovalStatus" NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ApprovalAction_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApprovalAction_approvalId_createdAt_idx" ON "ApprovalAction"("approvalId", "createdAt");
CREATE INDEX "ApprovalRequest_status_requiredRole_createdAt_idx" ON "ApprovalRequest"("status", "requiredRole", "createdAt");
CREATE INDEX "ApprovalRequest_requestedBy_createdAt_idx" ON "ApprovalRequest"("requestedBy", "createdAt");
CREATE INDEX "ApprovalRequest_relatedEntityType_relatedEntityId_idx" ON "ApprovalRequest"("relatedEntityType", "relatedEntityId");

-- AddForeignKey
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_requestedBy_fkey" FOREIGN KEY ("requestedBy") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ApprovalRequest" ADD CONSTRAINT "ApprovalRequest_reviewedBy_fkey" FOREIGN KEY ("reviewedBy") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "ApprovalAction" ADD CONSTRAINT "ApprovalAction_approvalId_fkey" FOREIGN KEY ("approvalId") REFERENCES "ApprovalRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "ApprovalAction" ADD CONSTRAINT "ApprovalAction_actorId_fkey" FOREIGN KEY ("actorId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
