import assert from "node:assert/strict";
import test from "node:test";
import { HttpError } from "../../shared/http-error";
import { assertTaskTransition } from "./task-workflow";

test("assigned developers may submit their task for review", () => {
  assert.doesNotThrow(() => assertTaskTransition(
    "IN_PROGRESS",
    "REVIEW",
    "developer-1",
    { id: "developer-1", roles: ["DEVELOPER"] },
  ));
});

test("team leads and project managers may send reviewed tasks to QA or return them for rework", () => {
  for (const role of ["TEAM_LEAD", "PROJECT_MANAGER"]) {
    const reviewer = { id: "reviewer-1", roles: [role] };
    assert.doesNotThrow(() => assertTaskTransition("REVIEW", "QA_PENDING", "developer-1", reviewer));
    assert.doesNotThrow(() => assertTaskTransition("REVIEW", "IN_PROGRESS", "developer-1", reviewer));
  }
});

test("developers cannot send a reviewed task to QA", () => {
  assert.throws(
    () => assertTaskTransition(
      "REVIEW",
      "QA_PENDING",
      "developer-1",
      { id: "developer-1", roles: ["DEVELOPER"] },
    ),
    (error: unknown) => error instanceof HttpError && error.statusCode === 403,
  );
});

test("developers cannot skip QA and complete a task", () => {
  assert.throws(
    () => assertTaskTransition(
      "IN_PROGRESS",
      "COMPLETED",
      "developer-1",
      { id: "developer-1", roles: ["DEVELOPER"] },
    ),
    (error: unknown) => error instanceof HttpError && error.statusCode === 409,
  );
});

test("only QA engineers may approve a task after testing", () => {
  assert.throws(
    () => assertTaskTransition(
      "QA_TESTING",
      "QA_APPROVED",
      "developer-1",
      { id: "developer-1", roles: ["DEVELOPER"] },
    ),
    (error: unknown) => error instanceof HttpError && error.statusCode === 403,
  );
  assert.doesNotThrow(() => assertTaskTransition(
    "QA_TESTING",
    "QA_APPROVED",
    "qa-1",
    { id: "qa-1", roles: ["QA_ENGINEER"] },
  ));
});

test("only the assigned developer may mark work as blocked", () => {
  assert.throws(
    () => assertTaskTransition(
      "IN_PROGRESS",
      "BLOCKED",
      "developer-1",
      { id: "developer-2", roles: ["DEVELOPER"] },
    ),
    (error: unknown) => error instanceof HttpError && error.statusCode === 403,
  );
});
