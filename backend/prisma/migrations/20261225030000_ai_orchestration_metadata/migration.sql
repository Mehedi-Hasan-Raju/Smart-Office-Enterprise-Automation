ALTER TYPE "WorkflowStatus" ADD VALUE 'PENDING';

ALTER TABLE "WorkflowRun"
  ADD COLUMN "inputData" JSONB,
  ADD COLUMN "outputData" JSONB,
  ADD COLUMN "currentStep" TEXT,
  ADD COLUMN "errorMessage" TEXT,
  ADD COLUMN "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "AgentRun"
  ADD COLUMN "workflowRunId" TEXT,
  ADD COLUMN "executionMetadata" JSONB,
  ADD COLUMN "errorMessage" TEXT;

CREATE INDEX "AgentRun_workflowRunId_createdAt_idx"
  ON "AgentRun"("workflowRunId", "createdAt");

ALTER TABLE "AgentRun"
  ADD CONSTRAINT "AgentRun_workflowRunId_fkey"
  FOREIGN KEY ("workflowRunId") REFERENCES "WorkflowRun"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
