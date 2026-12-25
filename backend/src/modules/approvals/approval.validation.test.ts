import assert from "node:assert/strict";
import test from "node:test";
import { createApprovalSchema } from "./approval.validation";

test("budget approvals require a project and the exact requested amount/currency", () => {
  assert.equal(createApprovalSchema.safeParse({
    title: "Budget request",
    requestType: "BUDGET",
    relatedEntityType: "Project",
    relatedEntityId: "project-1",
    requestData: { amount: 2500, currency: "USD" },
  }).success, true);
  assert.equal(createApprovalSchema.safeParse({
    title: "Budget request",
    requestType: "BUDGET",
    relatedEntityType: "Project",
    relatedEntityId: "project-1",
  }).success, false);
});

test("permission-change approvals must identify their target", () => {
  assert.equal(createApprovalSchema.safeParse({
    title: "Change permissions",
    requestType: "PERMISSION_CHANGE",
  }).success, false);
});

test("project-plan approvals are a supported role-gated request type", () => {
  assert.equal(createApprovalSchema.safeParse({
    title: "Project plan review",
    requestType: "PROJECT_PLAN",
    relatedEntityType: "WorkflowRun",
    relatedEntityId: "run-1",
    requestData: { workflowStage: "PROJECT_PLAN" },
  }).success, true);
});
