import re
import json
from datetime import date, timedelta
from typing import Any, TypedDict

from langgraph.graph import END, START, StateGraph

from app.agents.registry import AgentDefinition
from app.llm.provider import InvalidAgentOutput, ProviderFailure, provider
from app.schemas import (
    AuthenticatedUser,
    BudgetAnalysis,
    ProjectProposal,
    ResourceAnalysis,
    TaskBreakdown,
)
from app.tools.backend_client import BackendClient, BackendFailure
from app.workflows.assignment_planning import recommend_assignments
from app.workflows.common import WorkflowCancelled, ensure_workflow_active


class ProjectState(TypedDict, total=False):
    message: str
    run_id: str
    intent: str
    project_code: str
    proposal: dict[str, Any]
    task_plan: dict[str, Any]
    hr_analysis: dict[str, Any]
    finance_analysis: dict[str, Any]
    hr_error: str
    finance_error: str
    hr_permission_limited: bool
    finance_permission_limited: bool
    project: dict[str, Any]
    task_ids: list[str]
    approval: dict[str, Any]
    approval_stage: str
    stage_approvals: dict[str, dict[str, Any]]
    assignment_recommendations: list[dict[str, Any]]
    gate_approved: bool
    branch_failure: list[str]
    output: dict[str, Any]


def _explicit_budget(message: str) -> float | None:
    match = re.search(
        r"\b(?:budget|cost)\b[^0-9$]{0,20}\$?\s*([\d,]+(?:\.\d{1,2})?)|\$\s*([\d,]+(?:\.\d{1,2})?)",
        message,
        re.IGNORECASE,
    )
    if not match:
        return None
    value = match.group(1) or match.group(2)
    return float(value.replace(",", ""))


def _explicit_duration(message: str) -> int | None:
    match = re.search(
        r"\b(?:deadline|due\s+in|within)\b[^0-9]{0,16}(\d+)\s*(day|week|month)s?\b",
        message,
        re.IGNORECASE,
    )
    if not match:
        return None
    factor = {"day": 1, "week": 7, "month": 30}[match.group(2).casefold()]
    return int(match.group(1)) * factor


def _requested_name(message: str) -> str | None:
    match = re.search(
        r"\b(?:create|build|plan|start)\s+(?:an?\s+)?(.+?)(?:\s+project\b|[.!?])",
        message,
        re.IGNORECASE,
    )
    if not match:
        return None
    candidate = re.sub(r"\s+", " ", match.group(1)).strip(" .")
    return candidate[:180] if len(candidate) >= 2 else None


def _employee_summary(rows: list[dict[str, Any]]) -> dict[str, Any]:
    counts: dict[str, int] = {}
    for employee in rows:
        skills = employee.get("skills", [])
        if not isinstance(skills, list):
            continue
        for item in skills:
            skill = item.get("skill") if isinstance(item, dict) else None
            name = skill.get("name") if isinstance(skill, dict) else None
            if isinstance(name, str):
                counts[name] = counts.get(name, 0) + 1
    return {
        "employee_count": len(rows),
        "skill_counts": counts,
        "availability_data_included": False,
        "personal_data_excluded": True,
    }


def build_project_creation_graph(
    client: BackendClient,
    user: AuthenticatedUser,
    run_id: str,
    project_agent: AgentDefinition,
    task_agent: AgentDefinition,
    hr_agent: AgentDefinition,
    finance_agent: AgentDefinition,
):
    async def persist(state: ProjectState, current_step: str):
        stored = {key: value for key, value in state.items() if key not in {"branch_failure"}}
        await client.update_run(run_id, {"state": stored, "currentStep": current_step})

    async def begin_step(key: str, input_data: dict[str, Any]):
        run = await client.get_run(run_id)
        if run.get("status") == "CANCELLED":
            raise WorkflowCancelled("Workflow was cancelled by an authorized user")
        previous = next((step for step in run.get("steps", []) if step.get("stepKey") == key), None)
        attempt = int(previous.get("attempts", 0)) + 1 if isinstance(previous, dict) else 1
        await client.update_step(
            run_id,
            {
                "stepKey": key,
                "status": "RUNNING",
                "input": input_data,
                "eventKey": f"{run_id}:{key}:{attempt}:started",
            },
        )
        return attempt

    async def finish_step(key: str, attempt: int, output: dict[str, Any]):
        await client.update_step(
            run_id,
            {
                "stepKey": key,
                "status": "COMPLETED",
                "output": output,
                "eventKey": f"{run_id}:{key}:{attempt}:completed",
            },
        )

    async def create_agent(agent: AgentDefinition, payload: dict[str, Any]):
        return await client.create_agent_run(
            run_id,
            {"agentName": agent.name, "input": payload, "status": "RUNNING"},
        )

    async def complete_agent(agent_run: dict[str, Any], status: str, output: dict[str, Any] | None = None, error: str | None = None):
        await client.update_agent_run(
            agent_run["id"],
            {
                "status": status,
                **({"output": output} if output is not None else {}),
                **({"errorMessage": error} if error else {}),
            },
        )

    async def request_stage_approval(
        state: ProjectState,
        stage: str,
        request_type: str,
        title: str,
        description: str,
        request_data: dict[str, Any],
    ) -> bool:
        await ensure_workflow_active(client, run_id)
        current = await client.get_run(run_id)
        approvals = current.get("approvals", [])
        matching = [
            item for item in approvals
            if isinstance(item, dict)
            and isinstance(item.get("requestData"), dict)
            and item["requestData"].get("workflowStage") == stage
        ]
        latest = matching[0] if matching else None
        if isinstance(latest, dict):
            status = latest.get("status")
            if status == "APPROVED":
                approval = latest
                approved = True
            elif status == "PENDING":
                approval = latest
                approved = False
            elif status in {"REJECTED", "CANCELLED"}:
                raise BackendFailure(409, f"{stage.replace('_', ' ').title()} was rejected; submit a revised project command")
            else:
                raise BackendFailure(409, f"{stage.replace('_', ' ').title()} has an invalid approval status")
        else:
            await persist(state, f"waiting_{stage.casefold()}")
            approval = await client.create_approval(
                run_id,
                {
                    "title": title,
                    "description": description,
                    "requestType": request_type,
                    "requestData": {**request_data, "workflowStage": stage},
                },
            )
            approved = False

        state["approval"] = approval
        state["approval_stage"] = stage
        stage_approvals = dict(state.get("stage_approvals", {}))
        stage_approvals[stage] = {
            "id": approval["id"],
            "status": approval["status"],
            "requestType": approval["requestType"],
        }
        state["stage_approvals"] = stage_approvals
        state["gate_approved"] = approved
        output = dict(state.get("output", {})) if isinstance(state.get("output"), dict) else {}
        output["approvals"] = stage_approvals
        state["output"] = output
        if not approved:
            await client.update_run(
                run_id,
                {
                    "status": "WAITING_APPROVAL",
                    "state": state,
                    "outputData": output,
                    "currentStep": f"waiting_{stage.casefold()}",
                },
            )
        else:
            await persist(state, f"approved_{stage.casefold()}")
        return approved

    def gate_result(state: ProjectState, stage: str, approved: bool) -> dict[str, Any]:
        return {
            "approval": state["approval"],
            "approval_stage": stage,
            "stage_approvals": state["stage_approvals"],
            "gate_approved": approved,
            "output": state["output"],
        }

    async def plan_project(state: ProjectState):
        if state.get("proposal"):
            return {}
        attempt = await begin_step("project_planning", {"message": state["message"]})
        agent_run = await create_agent(project_agent, {"message": state["message"]})
        budget = _explicit_budget(state["message"])
        duration = _explicit_duration(state["message"])
        name = _requested_name(state["message"])
        instructions = {
            "request": state["message"],
            "explicit_budget": budget,
            "explicit_duration_days": duration,
            "requested_project_name": name,
            "policy": "Do not invent a budget. Keep it null when the user gave none. Clearly label estimates and assumptions.",
        }
        try:
            proposal = await provider.complete_structured(
                ProjectProposal,
                (
                    project_agent.system_prompt
                    + " Create a project proposal with milestones. Duration is an estimate only if not explicitly supplied. "
                    "Milestone offsets must be within duration. Do not claim any data was retrieved."
                ),
                json.dumps(instructions, ensure_ascii=True),
            )
            await ensure_workflow_active(client, run_id)
            data = proposal.model_dump(mode="json")
            if budget is None:
                data["budget"] = None
            else:
                data["budget"] = budget
            if duration is not None:
                data["duration_days"] = duration
                for milestone in data["milestones"]:
                    milestone["offset_days"] = min(milestone["offset_days"], duration)
            if name:
                data["name"] = name
            state["proposal"] = data
            await persist(state, "project_planning")
            await finish_step("project_planning", attempt, data)
            await complete_agent(agent_run, "COMPLETED", data)
            return {"proposal": data}
        except WorkflowCancelled:
            await complete_agent(agent_run, "SKIPPED", error="Workflow cancelled")
            raise
        except (ProviderFailure, InvalidAgentOutput, BackendFailure, ValueError) as error:
            message = str(error)[:1000]
            await complete_agent(agent_run, "FAILED", error=message)
            await client.update_run(
                run_id,
                {"status": "FAILED", "errorMessage": message, "eventType": "workflow:failed", "eventKey": f"{run_id}:planning:{attempt}:failed"},
            )
            raise

    async def request_plan_approval(state: ProjectState):
        state["output"] = {
            "proposal": state["proposal"],
            "approval_stage": "PROJECT_PLAN",
        }
        approved = await request_stage_approval(
            state,
            "PROJECT_PLAN",
            "PROJECT_PLAN",
            f"Project plan review: {state['proposal']['name']}",
            "Review the project proposal, estimated deadline, budget request, technology stack, and milestones. Reject with a comment to request a revised project command.",
            {"projectProposal": state["proposal"]},
        )
        return gate_result(state, "PROJECT_PLAN", approved)

    async def decompose_tasks(state: ProjectState):
        if state.get("task_plan"):
            return {}
        attempt = await begin_step("task_decomposition", {"proposal": state["proposal"]})
        agent_run = await create_agent(task_agent, {"proposal": state["proposal"]})
        milestones = state["proposal"]["milestones"]
        valid_milestone_indexes = list(range(len(milestones)))
        response_schema = TaskBreakdown.model_json_schema()
        response_schema["$defs"]["TaskProposal"]["properties"]["milestone_index"] = {
            "type": "integer",
            "enum": valid_milestone_indexes,
        }
        try:
            plan = await provider.complete_structured(
                TaskBreakdown,
                (
                    task_agent.system_prompt
                    + " Map every task to exactly one supplied milestone. milestone_index is zero-based; "
                    + f"the only valid values are {valid_milestone_indexes}. Do not assign employees."
                ),
                json.dumps({
                    "project": state["proposal"],
                    "milestones_by_index": [
                        {"milestone_index": index, "title": milestone.get("title", "")}
                        for index, milestone in enumerate(milestones)
                    ],
                    "rules": [
                        "Produce clear actionable tasks, no duplicate tasks.",
                        "Every milestone_index must refer to the supplied milestones.",
                        "Dependencies must not create cycles.",
                        "Use offsets within the project duration.",
                    ],
                }, ensure_ascii=True),
                response_schema=response_schema,
            )
            await ensure_workflow_active(client, run_id)
            for task in plan.tasks:
                if task.milestone_index >= len(state["proposal"]["milestones"]):
                    raise InvalidAgentOutput("Task proposal references an unknown milestone")
                if task.offset_days > state["proposal"]["duration_days"]:
                    raise InvalidAgentOutput("Task proposal extends past the project duration")
            data = plan.model_dump(mode="json")
            state["task_plan"] = data
            await persist(state, "task_decomposition")
            await finish_step("task_decomposition", attempt, data)
            await complete_agent(agent_run, "COMPLETED", data)
            return {"task_plan": data}
        except WorkflowCancelled:
            await complete_agent(agent_run, "SKIPPED", error="Workflow cancelled")
            raise
        except (ProviderFailure, InvalidAgentOutput, BackendFailure, ValueError) as error:
            message = str(error)[:1000]
            await complete_agent(agent_run, "FAILED", error=message)
            await client.update_run(
                run_id,
                {"status": "FAILED", "errorMessage": message, "eventType": "workflow:failed", "eventKey": f"{run_id}:task-planning:{attempt}:failed"},
            )
            raise

    async def analyze_resources(state: ProjectState):
        if state.get("hr_analysis"):
            return {}
        await ensure_workflow_active(client, run_id)
        agent_run = await create_agent(hr_agent, {"project": state.get("proposal")})
        try:
            rows = await client.employees(user)
            data = await provider.complete_structured(
                ResourceAnalysis,
                hr_agent.system_prompt + " Analyze the skill counts only. State that employee availability was not supplied; do not identify people or invent availability.",
                str({"project": state.get("proposal"), "workforce": _employee_summary(rows)}),
            )
            await ensure_workflow_active(client, run_id)
            output = data.model_dump(mode="json")
            await complete_agent(agent_run, "COMPLETED", output)
            return {"hr_analysis": output, "hr_error": None}
        except WorkflowCancelled:
            await complete_agent(agent_run, "SKIPPED", error="Workflow cancelled")
            raise
        except (ProviderFailure, InvalidAgentOutput, BackendFailure, ValueError) as error:
            message = str(error)[:1000]
            await complete_agent(agent_run, "FAILED", error=message)
            if isinstance(error, BackendFailure) and error.status_code == 403:
                return {"hr_error": message, "hr_permission_limited": True}
            return {"hr_error": message}

    async def analyze_budget(state: ProjectState):
        if state.get("finance_analysis"):
            return {}
        await ensure_workflow_active(client, run_id)
        agent_run = await create_agent(finance_agent, {"project": state.get("proposal")})
        try:
            overview = await client.finance_overview(user)
            data = await provider.complete_structured(
                BudgetAnalysis,
                finance_agent.system_prompt + " Do not infer this project's actual cost from company totals. If the project estimate is unsupported, leave it null.",
                str({"project": state.get("proposal"), "authorized_finance_overview": overview}),
            )
            await ensure_workflow_active(client, run_id)
            output = data.model_dump(mode="json")
            await complete_agent(agent_run, "COMPLETED", output)
            return {"finance_analysis": output, "finance_error": None}
        except WorkflowCancelled:
            await complete_agent(agent_run, "SKIPPED", error="Workflow cancelled")
            raise
        except (ProviderFailure, InvalidAgentOutput, BackendFailure, ValueError) as error:
            message = str(error)[:1000]
            await complete_agent(agent_run, "FAILED", error=message)
            if isinstance(error, BackendFailure) and error.status_code == 403:
                return {"finance_error": message, "finance_permission_limited": True}
            return {"finance_error": message}

    async def merge_analysis(state: ProjectState):
        errors = [
            f"{name}: {state[key]}"
            for name, key in (("HR", "hr_error"), ("Finance", "finance_error"))
            if state.get(key) and not state.get(f"{name.casefold()}_permission_limited")
        ]
        limitations = [
            f"{name} analysis omitted because this account lacks the required data permission."
            for name in ("HR", "Finance")
            if state.get(f"{name.casefold()}_permission_limited")
        ]
        if errors:
            state["branch_failure"] = errors
            state["output"] = {
                "proposal": state.get("proposal"),
                "task_plan": state.get("task_plan"),
                "hr_analysis": state.get("hr_analysis"),
                "finance_analysis": state.get("finance_analysis"),
                "retryable_branches": [name for name, key in (("HR", "hr_error"), ("Finance", "finance_error")) if state.get(key)],
                "analysis_limitations": limitations,
            }
            await persist(state, "parallel_analysis")
            return {"branch_failure": errors, "output": state["output"]}
        if limitations:
            state["output"] = {
                "proposal": state.get("proposal"),
                "task_plan": state.get("task_plan"),
                "hr_analysis": state.get("hr_analysis"),
                "finance_analysis": state.get("finance_analysis"),
                "analysis_limitations": limitations,
            }
        await persist(state, "parallel_analysis")
        return {"output": state["output"]} if limitations else {}

    async def create_drafts(state: ProjectState):
        await ensure_workflow_active(client, run_id)
        if (
            any(task["dependencies"] for task in state["task_plan"]["tasks"])
            and "tasks:assign" not in user.permissions
        ):
            raise BackendFailure(403, "The task plan requires the tasks:assign permission to save dependencies")
        if not state.get("dependencies_added"):
            current = await client.get_run(run_id)
            prior_draft_step = next(
                (
                    step for step in current.get("steps", [])
                    if isinstance(step, dict) and step.get("stepKey") == "draft_creation"
                ),
                None,
            )
            prior_draft_output = prior_draft_step.get("output") if isinstance(prior_draft_step, dict) else None
            if (
                isinstance(prior_draft_step, dict)
                and prior_draft_step.get("status") == "COMPLETED"
                and isinstance(prior_draft_output, dict)
                and isinstance(state.get("project"), dict)
                and prior_draft_output.get("projectId") == state["project"].get("id")
                and prior_draft_output.get("taskIds") == state.get("task_ids")
                and isinstance(state.get("task_ids"), list)
                and len(state["task_ids"]) == len(state["task_plan"]["tasks"])
            ):
                previous_output = state.get("output")
                previous_output = previous_output if isinstance(previous_output, dict) else {}
                return {
                    "dependencies_added": True,
                    "output": {
                        "proposal": state["proposal"],
                        "task_plan": state["task_plan"],
                        "hr_analysis": state.get("hr_analysis"),
                        "finance_analysis": state.get("finance_analysis"),
                        "analysis_limitations": previous_output.get("analysis_limitations", []),
                        "project": {
                            "id": state["project"]["id"],
                            "code": state.get("project_code", state["project"].get("code")),
                            "status": state["project"].get("status", "PLANNING"),
                        },
                        "task_ids": state["task_ids"],
                    },
                }
        if (
            state.get("project")
            and state.get("task_ids")
            and len(state["task_ids"]) == len(state["task_plan"]["tasks"])
            and state.get("dependencies_added")
        ):
            return {}

        proposal = state["proposal"]
        start = date.today()
        due = start + timedelta(days=proposal["duration_days"])
        code = state.get("project_code", f"AI-{run_id[-10:].upper()}")
        state["project_code"] = code
        milestone_data = [
            {
                "title": item["title"],
                "dueDate": (start + timedelta(days=item["offset_days"])).isoformat(),
            }
            for item in proposal["milestones"]
        ]
        attempt = await begin_step("draft_creation", {"proposal": proposal, "task_plan": state["task_plan"]})
        if not state.get("project"):
            project_body: dict[str, Any] = {
                    "sourceKey": run_id,
                    "code": code,
                    "name": proposal["name"],
                    "description": proposal["description"],
                    "startDate": start.isoformat(),
                    "dueDate": due.isoformat(),
                    "milestones": milestone_data,
                }
            if proposal.get("budget") is not None:
                project_body["budget"] = proposal["budget"]
            created = await client.create_project(user, project_body)
            state["project"] = created
            state["project_code"] = code
            state["task_ids"] = state.get("task_ids", [])
            await persist(state, "draft_creation")

        project = state["project"]
        milestones = project.get("milestones", [])
        task_ids = list(state.get("task_ids", []))
        plan = state["task_plan"]["tasks"]
        for index, task in enumerate(plan):
            if index < len(task_ids):
                continue
            await ensure_workflow_active(client, run_id)
            milestone_index = task["milestone_index"]
            if milestone_index >= len(milestones):
                raise InvalidAgentOutput("Project response did not contain all planned milestones")
            task_due = start + timedelta(days=task["offset_days"])
            created_task = await client.create_task(
                user,
                {
                    "sourceKey": f"{run_id}:task:{index}",
                    "projectId": project["id"],
                    "milestoneId": milestones[milestone_index]["id"],
                    "title": task["title"],
                    "description": task["description"],
                    "priority": task["priority"],
                    "dueDate": task_due.isoformat(),
                },
                f"{run_id}:task:{index}",
            )
            task_ids.append(created_task["id"])
            state["task_ids"] = task_ids
            await persist(state, "draft_creation")

        for task_index, task in enumerate(plan):
            for dependency_index in task["dependencies"]:
                await ensure_workflow_active(client, run_id)
                if dependency_index >= len(task_ids):
                    raise InvalidAgentOutput("Task dependency references an unknown task")
                try:
                    await client.add_task_dependency(user, task_ids[task_index], task_ids[dependency_index])
                except BackendFailure as error:
                    if error.status_code != 409:
                        raise
                    dependencies = await client.request(
                        "GET",
                        f"/tasks/{task_ids[task_index]}/dependencies",
                    )
                    existing = dependencies if isinstance(dependencies, list) else []
                    if not any(
                        isinstance(item, dict)
                        and isinstance(item.get("dependsOnTask"), dict)
                        and item["dependsOnTask"].get("id") == task_ids[dependency_index]
                        for item in existing
                    ):
                        raise

        state["dependencies_added"] = True
        await persist(state, "draft_creation")
        await finish_step(
            "draft_creation",
            attempt,
            {"projectId": project["id"], "taskIds": task_ids, "milestoneCount": len(milestones)},
        )
        state["output"] = {
            "proposal": proposal,
            "task_plan": state["task_plan"],
            "hr_analysis": state.get("hr_analysis"),
            "finance_analysis": state.get("finance_analysis"),
            "analysis_limitations": state.get("output", {}).get("analysis_limitations", []),
            "project": {"id": project["id"], "code": code, "status": project.get("status", "PLANNING")},
            "task_ids": task_ids,
        }
        await persist(state, "project_manager_review")
        return {
            "project": project,
            "project_code": code,
            "task_ids": task_ids,
            "output": state["output"],
            "dependencies_added": True,
        }

    async def request_resource_approval(state: ProjectState):
        recommendations = state.get("assignment_recommendations")
        if not isinstance(recommendations, list):
            tasks = await client.tasks_for_project(user, state["project"]["id"])
            candidates = await client.assignment_candidates(user, state["project"]["id"])
            tech_stack = state["proposal"].get("tech_stack", [])
            recommendations, _ = recommend_assignments(
                tasks,
                candidates,
                tech_stack if isinstance(tech_stack, list) else [],
            )
            if not recommendations:
                raise BackendFailure(409, "No active developers are eligible for this project's task assignments")
            state["assignment_recommendations"] = recommendations
            state["output"]["recommended_assignments"] = recommendations
            await persist(state, "resource_allocation_review")

        approved = await request_stage_approval(
            state,
            "RESOURCE_ALLOCATION",
            "RESOURCE_ALLOCATION",
            f"Resource allocation: {state['project'].get('name', state['project']['id'])}",
            (
                f"Review {len(recommendations)} proposed task assignment(s). Suggestions use recorded skills "
                "and active task counts. Employee availability is not available and has not been inferred."
            ),
            {
                "projectId": state["project"]["id"],
                "allocationScope": "PROJECT_BATCH",
                "assignments": recommendations,
            },
        )
        return gate_result(state, "RESOURCE_ALLOCATION", approved)

    async def request_budget_approval(state: ProjectState):
        proposal = state["proposal"]
        finance = state.get("finance_analysis", {})
        estimated_cost = finance.get("estimated_project_cost") if isinstance(finance, dict) else None
        finance_assessment = finance.get("budget_assessment") if isinstance(finance, dict) else None
        risks = finance.get("risks", []) if isinstance(finance, dict) else []
        approved = await request_stage_approval(
            state,
            "BUDGET_REVIEW",
            "BUDGET",
            f"Budget review: {state['project'].get('name', state['project']['id'])}",
            (
                f"Review the requested budget of {proposal.get('budget') if proposal.get('budget') is not None else 'unspecified'} USD. "
                f"Finance assessment: {finance_assessment or 'No finance analysis was available to the requester.'} "
                f"Estimated cost: {estimated_cost if estimated_cost is not None else 'not established'}. "
                f"Risks: {', '.join(str(item) for item in risks) if isinstance(risks, list) else 'none recorded'}."
            ),
            {
                "projectId": state["project"]["id"],
                "amount": proposal.get("budget"),
                "currency": "USD",
                "estimatedProjectCost": estimated_cost,
            },
        )
        return gate_result(state, "BUDGET_REVIEW", approved)

    async def request_project_approval(state: ProjectState):
        finance = state.get("finance_analysis")
        if not isinstance(finance, dict):
            finance = {}
        approved = await request_stage_approval(
            state,
            "FINAL_PROJECT_APPROVAL",
            "PROJECT",
            f"Final project approval: {state['project'].get('name', state['project']['id'])}",
            "Review the PM-approved plan, task breakdown, HR-approved resource recommendations, and Finance budget review. Approval allows the project to be activated.",
            {
                "projectId": state["project"]["id"],
                "projectCode": state.get("project_code", state["project"].get("code")),
                "projectProposal": state["proposal"],
                "taskPlan": state["task_plan"],
                "financeReview": finance,
                "assignments": state.get("assignment_recommendations", []),
                "assignmentCount": len(state.get("assignment_recommendations", [])),
                "budget": state["proposal"].get("budget"),
                "currency": "USD",
            },
        )
        return gate_result(state, "FINAL_PROJECT_APPROVAL", approved)

    def route_after_merge(state: ProjectState):
        return END if state.get("branch_failure") else "create_drafts"

    def route_after_gate(state: ProjectState, next_node: str):
        return next_node if state.get("gate_approved") else END

    graph = StateGraph(ProjectState)
    graph.add_node("project_planning", plan_project)
    graph.add_node("request_plan_approval", request_plan_approval)
    graph.add_node("task_decomposition", decompose_tasks)
    graph.add_node("hr_resource_analysis", analyze_resources)
    graph.add_node("finance_analysis", analyze_budget)
    graph.add_node("merge_analysis", merge_analysis)
    graph.add_node("create_drafts", create_drafts)
    graph.add_node("request_resource_approval", request_resource_approval)
    graph.add_node("request_budget_approval", request_budget_approval)
    graph.add_node("request_project_approval", request_project_approval)
    graph.add_edge(START, "project_planning")
    graph.add_edge("project_planning", "request_plan_approval")
    graph.add_conditional_edges(
        "request_plan_approval",
        lambda state: route_after_gate(state, "task_decomposition"),
    )
    graph.add_edge("task_decomposition", "hr_resource_analysis")
    graph.add_edge("task_decomposition", "finance_analysis")
    graph.add_edge("hr_resource_analysis", "merge_analysis")
    graph.add_edge("finance_analysis", "merge_analysis")
    graph.add_conditional_edges("merge_analysis", route_after_merge)
    graph.add_edge("create_drafts", "request_resource_approval")
    graph.add_conditional_edges(
        "request_resource_approval",
        lambda state: route_after_gate(state, "request_budget_approval"),
    )
    graph.add_conditional_edges(
        "request_budget_approval",
        lambda state: route_after_gate(state, "request_project_approval"),
    )
    graph.add_conditional_edges(
        "request_project_approval",
        lambda state: route_after_gate(state, "project_creation_finished"),
    )
    graph.add_node("project_creation_finished", lambda state: {})
    graph.add_edge("project_creation_finished", END)
    return graph.compile()


def persisted_project_state(run: dict[str, Any]) -> ProjectState:
    raw = run.get("state")
    state: dict[str, Any] = dict(raw) if isinstance(raw, dict) else {}
    agent_runs = run.get("agentRuns", [])
    if isinstance(agent_runs, list):
        for agent_name, state_key, error_key in (
            ("hr_workforce", "hr_analysis", "hr_error"),
            ("financial_intelligence", "finance_analysis", "finance_error"),
        ):
            matches = [
                item for item in agent_runs
                if isinstance(item, dict) and item.get("agentName") == agent_name
            ]
            if matches:
                latest = matches[-1]
                if latest.get("status") == "COMPLETED" and isinstance(latest.get("output"), dict):
                    state[state_key] = latest["output"]
                    state.pop(error_key, None)
                elif latest.get("status") == "FAILED":
                    state[error_key] = str(latest.get("errorMessage") or "Agent execution failed")
    return ProjectState(**state)
