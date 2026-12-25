import assert from "node:assert/strict";
import test from "node:test";
import { commandSchema } from "../ai/ai.validation";
import { workflowRunSchema, workflowStepSchema } from "./workflow.validation";

test("AI commands may select an agent without accepting caller-supplied identity", () => {
  assert.equal(commandSchema.safeParse({
    message: "Review my assigned tasks",
    agentName: "developer_assistant",
  }).success, true);
  assert.equal(commandSchema.safeParse({
    message: "Review my assigned tasks",
    agentName: "developer_assistant",
    role: "CEO",
  }).success, false);
});

test("workflow run payload defaults state and rejects unknown fields", () => {
  const parsed = workflowRunSchema.parse({ entityType: "Project", entityId: "project-1" });
  assert.deepEqual(parsed.state, {});
  assert.equal(workflowRunSchema.safeParse({
    entityType: "Project",
    entityId: "project-1",
    unexpected: true,
  }).success, false);
});

test("failed workflow steps require an error description", () => {
  assert.equal(workflowStepSchema.safeParse({ stepKey: "build", status: "FAILED" }).success, false);
  assert.equal(workflowStepSchema.safeParse({
    stepKey: "build",
    status: "FAILED",
    error: "Compilation failed",
  }).success, true);
});
