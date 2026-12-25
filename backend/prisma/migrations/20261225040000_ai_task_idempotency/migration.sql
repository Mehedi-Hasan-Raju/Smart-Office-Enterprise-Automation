ALTER TABLE "Project" ADD COLUMN "sourceKey" TEXT;

CREATE UNIQUE INDEX "Project_sourceKey_key" ON "Project"("sourceKey");

ALTER TABLE "Task" ADD COLUMN "sourceKey" TEXT;
ALTER TABLE "Task" ADD COLUMN "milestoneId" TEXT;

CREATE UNIQUE INDEX "Task_sourceKey_key" ON "Task"("sourceKey");
CREATE INDEX "Task_milestoneId_idx" ON "Task"("milestoneId");

ALTER TABLE "Task"
ADD CONSTRAINT "Task_milestoneId_fkey"
FOREIGN KEY ("milestoneId") REFERENCES "Milestone"("id")
ON DELETE SET NULL ON UPDATE CASCADE;
