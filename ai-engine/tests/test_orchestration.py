import asyncio
import copy
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app.agents.registry import AGENTS
from app.main import app
from app.orchestration.intent import detect_intent, resolve_agent
from app.schemas import (
    AuthenticatedUser,
    BudgetAnalysis,
    ProjectProposal,
    ResourceAnalysis,
    TaskBreakdown,
    TaskProposal,
)
from app.tools.backend_client import BackendFailure
from app.workflows.common import WorkflowCancelled
from app.workflows.project_delivery import advance_project_delivery
from app.workflows.project_creation import build_project_creation_graph, persisted_project_state


class FakeBackendClient:
    def __init__(
        self,
        fail_finance_once: bool = False,
        deny_finance: bool = False,
        deny_employees: bool = False,
    ):
        self.run = {
            "id": "run-1234567890",
            "status": "RUNNING",
            "workflow": {"name": "project_creation_to_approval"},
            "steps": [],
            "agentRuns": [],
            "approvals": [],
            "state": {},
        }
        self.fail_finance_once = fail_finance_once
        self.deny_finance = deny_finance
        self.deny_employees = deny_employees
        self.employee_calls = 0
        self.finance_calls = 0
        self.active_branches = 0
        self.max_parallel_branches = 0
        self.projects_by_key: dict[str, dict] = {}
        self.tasks_by_key: dict[str, dict] = {}
        self.delivery_tasks: list[dict] = []
        self.approval_count = 0
        self.candidate_rows = [
            {"userId": "dev-1", "name": "Developer One", "skills": ["React"], "activeTaskCount": 1},
            {"userId": "dev-2", "name": "Developer Two", "skills": ["Node.js"], "activeTaskCount": 0},
        ]
        self.assignment_calls = 0

    async def get_run(self, run_id):
        return copy.deepcopy(self.run)

    async def update_run(self, run_id, body):
        self.run.update(copy.deepcopy(body))
        return copy.deepcopy(self.run)

    async def update_step(self, run_id, body):
        current = next(
            (item for item in self.run["steps"] if item["stepKey"] == body["stepKey"]),
            None,
        )
        if current is None:
            current = {"stepKey": body["stepKey"], "attempts": 0}
            self.run["steps"].append(current)
        if current.get("status") in {"COMPLETED", "SKIPPED"} and body["status"] != current["status"]:
            raise BackendFailure(409, "A completed workflow step cannot be changed")
        if body["status"] == "RUNNING":
            current["attempts"] += 1
            self.run["status"] = "RUNNING"
        current.update(copy.deepcopy(body))
        return copy.deepcopy(current)

    async def create_agent_run(self, run_id, body):
        result = {
            **copy.deepcopy(body),
            "id": f"agent-{len(self.run['agentRuns']) + 1}",
        }
        self.run["agentRuns"].append(result)
        return result

    async def update_agent_run(self, agent_run_id, body):
        result = next(item for item in self.run["agentRuns"] if item["id"] == agent_run_id)
        result.update(copy.deepcopy(body))
        return result

    async def employees(self, user):
        self.employee_calls += 1
        if self.deny_employees:
            raise BackendFailure(403, "Permission required: employees:read")
        await self._branch_delay()
        return [{"skills": [{"skill": {"name": "React"}}]}]

    async def finance_overview(self, user):
        self.finance_calls += 1
        if self.deny_finance:
            raise BackendFailure(403, "Permission required: finance:read")
        await self._branch_delay()
        if self.fail_finance_once:
            self.fail_finance_once = False
            raise BackendFailure(502, "Finance service is unavailable")
        return {"budgetTotal": "10000", "expenseTotal": "2500", "revenueTotal": "0"}

    async def _branch_delay(self):
        self.active_branches += 1
        self.max_parallel_branches = max(self.max_parallel_branches, self.active_branches)
        await asyncio.sleep(0.01)
        self.active_branches -= 1

    async def create_project(self, user, body):
        project = self.projects_by_key.get(body["sourceKey"])
        if project is None:
            project = {
                "id": "project-1",
                "code": body["code"],
                "name": body["name"],
                "status": "PLANNING",
                "milestones": [
                    {"id": f"milestone-{index}", **item}
                    for index, item in enumerate(body["milestones"])
                ],
            }
            self.projects_by_key[body["sourceKey"]] = project
        return copy.deepcopy(project)

    async def create_task(self, user, body, idempotency_key):
        task = self.tasks_by_key.get(idempotency_key)
        if task is None:
            task = {"id": f"task-{len(self.tasks_by_key) + 1}", **body}
            self.tasks_by_key[idempotency_key] = task
        return copy.deepcopy(task)

    async def add_task_dependency(self, user, task_id, depends_on_id):
        return {"taskId": task_id, "dependsOnId": depends_on_id}

    async def create_approval(self, run_id, body):
        self.approval_count += 1
        approval = {"id": f"approval-{self.approval_count}", "status": "PENDING", **body}
        self.run["approvals"].append(approval)
        self.run["status"] = "WAITING_APPROVAL"
        return copy.deepcopy(approval)

    def approve_stage(self, stage):
        approval = next(
            item for item in self.run["approvals"]
            if item.get("requestData", {}).get("workflowStage") == stage
        )
        approval["status"] = "APPROVED"
        self.run["status"] = "RUNNING"

    async def tasks_for_project(self, user, project_id):
        planned_tasks = [
            {"status": "TODO", "assigneeId": None, **task}
            for task in self.tasks_by_key.values()
        ]
        return copy.deepcopy(self.delivery_tasks + planned_tasks)

    def require_permission(self, user, permission):
        if permission not in user.permissions:
            raise BackendFailure(403, f"Permission required: {permission}")

    async def assignment_candidates(self, user, project_id):
        self.require_permission(user, "tasks:assign")
        return copy.deepcopy(self.candidate_rows)

    async def apply_approved_assignments(self, user, run_id, approval_id):
        self.require_permission(user, "tasks:assign")
        self.assignment_calls += 1
        approval = next(item for item in self.run["approvals"] if item["id"] == approval_id)
        for assignment in approval["requestData"]["assignments"]:
            task = next(item for item in self.delivery_tasks if item["id"] == assignment["taskId"])
            task["assigneeId"] = assignment["assigneeId"]
            task["status"] = "ASSIGNED"
        return {"projectId": "project-1", "applied": True}

    async def complete_project(self, user, project_id):
        project = self.run["state"]["project"]
        project["status"] = "COMPLETED"
        return copy.deepcopy(project)


def authorized_user():
    return AuthenticatedUser(
        id="user-1",
        name="Project Owner",
        email="owner@example.test",
        roles=["CEO"],
        permissions=[
            "ai:use",
            "projects:read",
            "projects:write",
            "tasks:read",
            "tasks:create",
            "tasks:assign",
            "employees:read",
            "finance:read",
            "approvals:request",
        ],
    )


def proposal_for(response_model):
    if response_model is ProjectProposal:
        return ProjectProposal(
            name="e-commerce website",
            description="A draft online storefront.",
            duration_days=15,
            budget=5000,
            tech_stack=["React", "Node.js", "PostgreSQL"],
            milestones=[
                {"title": "Foundation", "offset_days": 5},
                {"title": "Quality and release readiness", "offset_days": 15},
            ],
            risks=["Scope may exceed the schedule."],
            assumptions=[],
        )
    if response_model is TaskBreakdown:
        return TaskBreakdown(tasks=[
            TaskProposal(
                title="Create storefront shell",
                description="Implement the initial storefront layout.",
                priority="HIGH",
                milestone_index=0,
                offset_days=4,
            ),
        ])
    if response_model is ResourceAnalysis:
        return ResourceAnalysis(
            matching_skill_counts={"React": 1},
            recommendation="One React skill match is present.",
            constraints=["Availability data was not supplied."],
        )
    if response_model is BudgetAnalysis:
        return BudgetAnalysis(
            requested_budget=5000,
            budget_assessment="Company finance totals are available, but project actual cost is not.",
            risks=[],
        )
    raise AssertionError(f"Unexpected response schema: {response_model}")


class IntentTests(unittest.TestCase):
    def test_create_project_intent_and_role_guard(self):
        intent = detect_intent("Create an e-commerce website project. Deadline 15 days. Budget $5,000.")
        self.assertIsNotNone(intent)
        self.assertEqual(intent.key, "CREATE_PROJECT")
        developer = AuthenticatedUser(
            id="dev",
            name="Developer",
            email="dev@example.test",
            roles=["DEVELOPER"],
            permissions=["ai:use"],
        )
        with self.assertRaises(BackendFailure):
            resolve_agent(developer, intent)

    def test_selected_agent_must_be_role_authorized_and_match_detected_intent(self):
        developer = AuthenticatedUser(
            id="dev",
            name="Developer",
            email="dev@example.test",
            roles=["DEVELOPER"],
            permissions=["ai:use"],
        )
        self.assertEqual(resolve_agent(developer, None, "developer_assistant").name, "developer_assistant")
        with self.assertRaises(BackendFailure) as forbidden:
            resolve_agent(developer, None, "financial_intelligence")
        self.assertEqual(forbidden.exception.status_code, 403)

        ceo = authorized_user()
        project_intent = detect_intent("Create a new project plan")
        with self.assertRaises(BackendFailure) as mismatch:
            resolve_agent(ceo, project_intent, "financial_intelligence")
        self.assertEqual(mismatch.exception.status_code, 400)

    def test_browser_request_cannot_supply_identity_or_role(self):
        from fastapi.testclient import TestClient

        with TestClient(app) as client:
            response = client.post(
                "/api/v1/assistant/route",
                json={"message": "summarize projects", "user_id": "someone-else", "role": "CEO"},
            )
        self.assertEqual(response.status_code, 422)

    def test_agent_catalog_uses_backend_verified_roles(self):
        from fastapi.testclient import TestClient

        user = authorized_user()
        with (
            patch("app.main.settings", SimpleNamespace(internal_secret="test-shared-secret")),
            patch("app.main.BackendClient.current_user", return_value=user),
            TestClient(app) as client,
        ):
            response = client.get(
                "/api/v1/agents",
                headers={
                    "x-ai-service-key": "test-shared-secret",
                    "authorization": "Bearer verified-by-backend",
                },
            )
        self.assertEqual(response.status_code, 200)
        agent_names = {item["name"] for item in response.json()["agents"]}
        self.assertIn("executive_intelligence", agent_names)
        self.assertNotIn("developer_assistant", agent_names)


class RetryWorkflowTests(unittest.TestCase):
    class RetryClient:
        def __init__(self, permissions, approvals=None):
            self.run = {
                "id": "run-1",
                "status": "FAILED",
                "workflow": {"name": "project_creation_to_approval"},
                "approvals": approvals or [],
                "inputData": {"message": "Create a project", "agent": "project_planning"},
                "currentStep": "waiting_approval",
            }
            self.permissions = permissions
            self.update_calls = []

        async def get_run(self, run_id):
            return self.run

        async def update_run(self, run_id, body):
            self.update_calls.append(body)
            self.run.update(copy.deepcopy(body))

        def require_permission(self, user, permission):
            if permission not in self.permissions:
                raise BackendFailure(403, f"Permission required: {permission}")

    def _retry(self, client, user):
        from fastapi.testclient import TestClient

        with (
            patch("app.main.settings", SimpleNamespace(openai_api_key="test-key")),
            patch("app.main.authenticated_context", new=AsyncMock(return_value=(client, user))),
            TestClient(app) as test_client,
        ):
            return test_client.post("/api/v1/assistant/workflows/run-1/retry")

    def test_rejected_project_approval_cannot_be_retried(self):
        client = self.RetryClient(
            authorized_user().permissions,
            approvals=[{"status": "REJECTED", "requestType": "PROJECT"}],
        )

        response = self._retry(client, authorized_user())

        self.assertEqual(response.status_code, 409)
        self.assertEqual(client.update_calls, [])

    def test_missing_permission_does_not_leave_workflow_running(self):
        user = AuthenticatedUser(
            id="user-1",
            name="Project Owner",
            email="owner@example.test",
            roles=["CEO"],
            permissions=["ai:use"],
        )
        client = self.RetryClient(user.permissions)

        response = self._retry(client, user)

        self.assertEqual(response.status_code, 403)
        self.assertEqual(client.update_calls, [])

    def test_retry_recovers_a_run_with_an_existing_pending_approval(self):
        client = self.RetryClient(
            authorized_user().permissions,
            approvals=[{"status": "PENDING", "requestType": "PROJECT"}],
        )

        response = self._retry(client, authorized_user())

        self.assertEqual(response.status_code, 200)
        self.assertEqual([item["status"] for item in client.update_calls], ["RUNNING", "WAITING_APPROVAL"])
        self.assertEqual(client.run["status"], "WAITING_APPROVAL")


class ProjectWorkflowTests(unittest.IsolatedAsyncioTestCase):
    async def _graph(self, client):
        user = authorized_user()
        return build_project_creation_graph(
            client,
            user,
            client.run["id"],
            AGENTS["project_planning"],
            AGENTS["task_management"],
            AGENTS["hr_workforce"],
            AGENTS["financial_intelligence"],
        )

    async def test_project_workflow_waits_for_each_role_in_order_before_final_approval(self):
        client = FakeBackendClient()
        task_milestone_enums = []

        async def mocked_complete(response_model, system_prompt, user_content, response_schema=None):
            if response_model is TaskBreakdown:
                task_milestone_enums.append(
                    response_schema["$defs"]["TaskProposal"]["properties"]["milestone_index"]["enum"]
                )
            return proposal_for(response_model)

        with patch("app.workflows.project_creation.provider.complete_structured", new=mocked_complete):
            graph = await self._graph(client)
            result = await graph.ainvoke({
                "message": "Create an e-commerce website project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            self.assertEqual(result["approval"]["requestType"], "PROJECT_PLAN")
            self.assertEqual(client.run["currentStep"], "waiting_project_plan")
            self.assertEqual(client.projects_by_key, {})
            self.assertEqual(client.tasks_by_key, {})

            client.approve_stage("PROJECT_PLAN")
            state = persisted_project_state(client.run)
            state.update({
                "message": "Create an e-commerce website project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            result = await graph.ainvoke(state)
            self.assertEqual(result["approval"]["requestType"], "RESOURCE_ALLOCATION")
            self.assertEqual(client.run["currentStep"], "waiting_resource_allocation")
            self.assertGreaterEqual(client.max_parallel_branches, 2)
            self.assertEqual(len(client.projects_by_key), 1)
            self.assertEqual(len(client.tasks_by_key), 1)
            self.assertEqual(client.assignment_calls, 0)

            client.approve_stage("RESOURCE_ALLOCATION")
            state = persisted_project_state(client.run)
            state.update({
                "message": "Create an e-commerce website project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            result = await graph.ainvoke(state)
            self.assertEqual(result["approval"]["requestType"], "BUDGET")
            self.assertEqual(client.run["currentStep"], "waiting_budget_review")

            client.approve_stage("BUDGET_REVIEW")
            state = persisted_project_state(client.run)
            state.update({
                "message": "Create an e-commerce website project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            result = await graph.ainvoke(state)

        self.assertEqual(client.run["status"], "WAITING_APPROVAL")
        self.assertEqual(client.run["currentStep"], "waiting_final_project_approval")
        self.assertEqual(result["approval"]["requestType"], "PROJECT")
        self.assertEqual(result["approval"]["requestData"]["workflowStage"], "FINAL_PROJECT_APPROVAL")
        self.assertEqual(result["approval"]["requestData"]["projectProposal"]["name"], "e-commerce website")
        self.assertEqual(len(result["approval"]["requestData"]["taskPlan"]["tasks"]), 1)
        self.assertEqual(task_milestone_enums, [[0, 1]])
        self.assertEqual(client.assignment_calls, 0)
        self.assertEqual(result["approval"]["status"], "PENDING")
        self.assertEqual(result["output"]["project"]["status"], "PLANNING")
        self.assertIsNone(result.get("branch_failure"))

    async def test_failed_finance_branch_can_retry_without_repeating_hr_or_drafts(self):
        client = FakeBackendClient(fail_finance_once=True)

        async def mocked_complete(response_model, system_prompt, user_content, response_schema=None):
            return proposal_for(response_model)

        with patch("app.workflows.project_creation.provider.complete_structured", new=mocked_complete):
            graph = await self._graph(client)
            first = await graph.ainvoke({
                "message": "Create an e-commerce project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            self.assertEqual(first["approval"]["requestType"], "PROJECT_PLAN")
            client.approve_stage("PROJECT_PLAN")
            state = persisted_project_state(client.run)
            state.update({
                "message": "Create an e-commerce project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            first = await graph.ainvoke(state)
            self.assertTrue(first["branch_failure"])
            self.assertIsNotNone(first.get("hr_analysis"))
            self.assertIsNone(first.get("finance_analysis"))
            await client.update_run(client.run["id"], {"status": "FAILED"})
            recovered = persisted_project_state(client.run)
            recovered.update({
                "message": "Create an e-commerce project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            await client.update_run(client.run["id"], {"status": "RUNNING"})
            result = await graph.ainvoke(recovered)

        self.assertEqual(client.employee_calls, 1)
        self.assertEqual(client.finance_calls, 2)
        self.assertEqual(len(client.projects_by_key), 1)
        self.assertEqual(len(client.tasks_by_key), 1)
        self.assertFalse(result.get("branch_failure"))
        self.assertEqual(result["approval"]["requestType"], "RESOURCE_ALLOCATION")

    async def test_retry_skips_completed_drafts_when_dependency_marker_is_missing(self):
        client = FakeBackendClient()

        async def mocked_complete(response_model, system_prompt, user_content, response_schema=None):
            return proposal_for(response_model)

        with patch("app.workflows.project_creation.provider.complete_structured", new=mocked_complete):
            graph = await self._graph(client)
            await graph.ainvoke({
                "message": "Create an e-commerce website project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            client.approve_stage("PROJECT_PLAN")
            state = persisted_project_state(client.run)
            state.update({
                "message": "Create an e-commerce website project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            first = await graph.ainvoke(state)
            self.assertEqual(first["approval"]["requestType"], "RESOURCE_ALLOCATION")
            original_task_ids = list(client.run["state"]["task_ids"])

            client.run["state"].pop("dependencies_added", None)
            client.run["status"] = "FAILED"
            retry_state = persisted_project_state(client.run)
            retry_state.update({
                "message": "Create an e-commerce website project. Deadline 15 days. Budget $5,000.",
                "run_id": client.run["id"],
            })
            retried = await graph.ainvoke(retry_state)

        draft_step = next(step for step in client.run["steps"] if step["stepKey"] == "draft_creation")
        self.assertEqual(retried["approval"]["requestType"], "RESOURCE_ALLOCATION")
        self.assertEqual(draft_step["status"], "COMPLETED")
        self.assertEqual(draft_step["attempts"], 1)
        self.assertEqual(client.run["state"]["task_ids"], original_task_ids)
        self.assertEqual(len(client.projects_by_key), 1)
        self.assertEqual(len(client.tasks_by_key), len(original_task_ids))
        self.assertEqual(client.run["status"], "WAITING_APPROVAL")

    async def test_missing_hr_and_finance_read_permissions_do_not_block_project_approval(self):
        client = FakeBackendClient(deny_finance=True, deny_employees=True)

        async def mocked_complete(response_model, system_prompt, user_content, response_schema=None):
            return proposal_for(response_model)

        with patch("app.workflows.project_creation.provider.complete_structured", new=mocked_complete):
            graph = await self._graph(client)
            result = await graph.ainvoke({
                "message": "Create an e-commerce project.",
                "run_id": client.run["id"],
            })
            self.assertEqual(result["approval"]["requestType"], "PROJECT_PLAN")
            self.assertEqual(client.employee_calls, 0)
            self.assertEqual(client.finance_calls, 0)
            client.approve_stage("PROJECT_PLAN")
            state = persisted_project_state(client.run)
            state.update({"message": "Create an e-commerce project.", "run_id": client.run["id"]})
            result = await graph.ainvoke(state)

        self.assertEqual(client.run["status"], "WAITING_APPROVAL")
        self.assertIsNone(result.get("branch_failure"))
        self.assertEqual(result["approval"]["requestType"], "RESOURCE_ALLOCATION")
        self.assertEqual(len(result["output"]["analysis_limitations"]), 2)

    async def test_cancelled_workflow_stops_before_creating_drafts(self):
        client = FakeBackendClient()
        client.run["status"] = "CANCELLED"
        graph = await self._graph(client)
        with self.assertRaises(WorkflowCancelled):
            await graph.ainvoke({
                "message": "Create an e-commerce project.",
                "run_id": client.run["id"],
            })
        self.assertEqual(client.projects_by_key, {})

    def test_task_plan_rejects_dependency_cycles(self):
        with self.assertRaises(ValueError):
            TaskBreakdown(tasks=[
                TaskProposal(title="One", description="One task.", milestone_index=0, offset_days=1, dependencies=[1]),
                TaskProposal(title="Two", description="Another task.", milestone_index=0, offset_days=2, dependencies=[0]),
            ])


class ProjectDeliveryTests(unittest.IsolatedAsyncioTestCase):
    async def test_assignment_suggestions_use_skill_match_then_active_workload(self):
        client = FakeBackendClient()
        client.run["state"] = {
            "project": {"id": "project-1", "name": "Storefront", "status": "ACTIVE"},
            "proposal": {"tech_stack": ["React"]},
            "delivery_started": True,
        }
        client.delivery_tasks = [{
            "id": "task-1",
            "title": "Build the React storefront",
            "description": "Implement the product listing.",
            "status": "TODO",
            "assigneeId": None,
        }]
        client.candidate_rows = [
            {"userId": "dev-1", "name": "Developer One", "skills": ["React"], "activeTaskCount": 4},
            {"userId": "dev-2", "name": "Developer Two", "skills": ["React"], "activeTaskCount": 1},
            {"userId": "dev-3", "name": "Developer Three", "skills": ["Python"], "activeTaskCount": 0},
        ]

        result = await advance_project_delivery(client, authorized_user(), client.run)

        approval = result["approvals"][0]
        self.assertEqual(result["status"], "WAITING_APPROVAL")
        self.assertEqual(approval["requestType"], "RESOURCE_ALLOCATION")
        self.assertEqual(approval["requestData"]["allocationScope"], "PROJECT_BATCH")
        self.assertEqual(len(approval["requestData"]["assignments"]), 1)
        self.assertEqual(approval["requestData"]["assignments"][0]["assigneeId"], "dev-2")
        self.assertEqual(client.approval_count, 1)
        self.assertEqual(client.assignment_calls, 0)

    async def test_hr_approval_applies_batch_before_waiting_for_task_work(self):
        client = FakeBackendClient()
        client.run["state"] = {
            "project": {"id": "project-1", "name": "Storefront", "status": "ACTIVE"},
            "delivery_started": True,
        }
        client.delivery_tasks = [{
            "id": "task-1",
            "title": "Build React storefront",
            "status": "TODO",
            "assigneeId": None,
        }]
        pending = await advance_project_delivery(client, authorized_user(), client.run)
        client.run["approvals"][0]["status"] = "APPROVED"
        client.run["status"] = "RUNNING"

        result = await advance_project_delivery(client, authorized_user(), client.run)

        self.assertEqual(pending["status"], "WAITING_APPROVAL")
        self.assertEqual(client.assignment_calls, 1)
        self.assertEqual(client.delivery_tasks[0]["status"], "ASSIGNED")
        self.assertEqual(client.delivery_tasks[0]["assigneeId"], "dev-1")
        self.assertEqual(result["state"]["delivery"]["phase"], "awaiting_task_work")

    async def test_rejected_assignment_batch_suggests_an_alternative_developer(self):
        client = FakeBackendClient()
        client.run["state"] = {
            "project": {"id": "project-1", "name": "Storefront", "status": "ACTIVE"},
            "proposal": {"tech_stack": ["React"]},
            "delivery_started": True,
        }
        client.delivery_tasks = [{
            "id": "task-1",
            "title": "Build React storefront",
            "status": "TODO",
            "assigneeId": None,
        }]
        client.run["approvals"] = [{
            "id": "approval-old",
            "status": "REJECTED",
            "requestType": "RESOURCE_ALLOCATION",
            "requestData": {
                "projectId": "project-1",
                "allocationScope": "PROJECT_BATCH",
                "assignments": [{"taskId": "task-1", "assigneeId": "dev-1"}],
            },
        }]

        result = await advance_project_delivery(client, authorized_user(), client.run)

        self.assertEqual(result["approvals"][-1]["status"], "PENDING")
        self.assertEqual(
            result["approvals"][-1]["requestData"]["assignments"][0]["assigneeId"],
            "dev-2",
        )

    async def test_no_active_developer_leaves_tasks_unassigned_without_approval(self):
        client = FakeBackendClient()
        client.run["state"] = {
            "project": {"id": "project-1", "name": "Storefront", "status": "ACTIVE"},
            "delivery_started": True,
        }
        client.delivery_tasks = [{
            "id": "task-1",
            "title": "Build storefront",
            "status": "TODO",
            "assigneeId": None,
        }]
        client.candidate_rows = []

        result = await advance_project_delivery(client, authorized_user(), client.run)

        self.assertEqual(result["state"]["delivery"]["phase"], "awaiting_workforce")
        self.assertEqual(result["state"]["delivery"]["unassigned_task_ids"], ["task-1"])
        self.assertEqual(client.approval_count, 0)
        self.assertEqual(client.assignment_calls, 0)

    async def test_task_and_project_release_approvals_gate_delivery_completion(self):
        client = FakeBackendClient()
        client.run["state"] = {
            "project": {"id": "project-1", "name": "Storefront", "status": "ACTIVE"},
            "proposal": {"budget": 5000},
            "finance_analysis": {
                "estimated_project_cost": 4200,
                "budget_assessment": "The estimate is within the requested budget.",
                "risks": ["Hosting costs may vary."],
            },
            "delivery_started": True,
            "output": {},
        }
        client.delivery_tasks = [
            {"id": "task-1", "title": "QA-approved task", "status": "QA_APPROVED", "assigneeId": "dev-1"},
        ]
        user = authorized_user()

        first = await advance_project_delivery(client, user, client.run)

        self.assertEqual(first["status"], "WAITING_APPROVAL")
        self.assertEqual(first["approvals"][0]["requestType"], "RELEASE")
        self.assertEqual(first["approvals"][0]["requestData"]["releaseScope"], "TASK")
        self.assertEqual(first["approvals"][0]["requestData"]["taskId"], "task-1")

        client.run["approvals"][0]["status"] = "APPROVED"
        client.run["status"] = "RUNNING"
        client.delivery_tasks[0]["status"] = "COMPLETED"
        second = await advance_project_delivery(client, user, client.run)

        self.assertEqual(second["status"], "WAITING_APPROVAL")
        self.assertEqual(second["approvals"][1]["requestData"]["projectId"], "project-1")
        self.assertEqual(second["approvals"][1]["requestData"]["releaseScope"], "PROJECT")

        client.run["approvals"][1]["status"] = "APPROVED"
        client.run["status"] = "RUNNING"
        completed = await advance_project_delivery(client, user, client.run)

        self.assertEqual(completed["status"], "COMPLETED")
        self.assertEqual(completed["state"]["project"]["status"], "COMPLETED")
        self.assertEqual(completed["state"]["delivery"]["phase"], "completed")
        report = completed["outputData"]["final_report"]
        self.assertEqual(report["task_summary"]["completion_rate_percent"], 100)
        self.assertEqual(report["budget_review"]["requested_budget"], 5000)
        self.assertEqual(report["budget_review"]["estimated_project_cost"], 4200)
        self.assertIsNone(report["budget_review"]["actual_project_spend"])

    async def test_delivery_waits_for_existing_task_work(self):
        client = FakeBackendClient()
        client.run["state"] = {
            "project": {"id": "project-1", "name": "Storefront", "status": "ACTIVE"},
            "delivery_started": True,
        }
        client.delivery_tasks = [{"id": "task-1", "title": "Assigned task", "status": "ASSIGNED"}]

        result = await advance_project_delivery(client, authorized_user(), client.run)

        self.assertEqual(result["status"], "RUNNING")
        self.assertEqual(result["currentStep"], "delivery_waiting_tasks")
        self.assertEqual(result["state"]["delivery"]["phase"], "awaiting_task_work")
        self.assertEqual(client.approval_count, 0)


if __name__ == "__main__":
    unittest.main()
