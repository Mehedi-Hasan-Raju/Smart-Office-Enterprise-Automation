import hashlib
import json
from typing import Any

from app.schemas import AuthenticatedUser
from app.tools.backend_client import BackendClient, BackendFailure
from app.workflows.assignment_planning import recommend_assignments


TERMINAL_TASK_STATUSES = {"COMPLETED", "CANCELLED"}


def _approval_matches(
    approval: Any,
    *,
    request_type: str,
    entity_key: str,
    entity_id: str,
    release_scope: str,
    exclude_key: str | None = None,
) -> bool:
    if not isinstance(approval, dict) or approval.get("requestType") != request_type:
        return False
    request_data = approval.get("requestData")
    return (
        isinstance(request_data, dict)
        and request_data.get("releaseScope") == release_scope
        and request_data.get(entity_key) == entity_id
        and (exclude_key is None or request_data.get(exclude_key) is None)
    )


def _delivery_summary(tasks: list[dict[str, Any]]) -> dict[str, Any]:
    terminal = [task for task in tasks if task.get("status") in TERMINAL_TASK_STATUSES]
    return {
        "total_tasks": len(tasks),
        "completed_tasks": sum(task.get("status") == "COMPLETED" for task in tasks),
        "cancelled_tasks": sum(task.get("status") == "CANCELLED" for task in tasks),
        "tasks": [
            {
                key: task.get(key)
                for key in ("id", "title", "status", "assigneeId")
                if key in task
            }
            for task in tasks
        ],
        "all_tasks_terminal": len(terminal) == len(tasks),
    }


def _assignment_batch_matches(approval: Any, project_id: str) -> bool:
    if not isinstance(approval, dict) or approval.get("requestType") != "RESOURCE_ALLOCATION":
        return False
    request_data = approval.get("requestData")
    return (
        isinstance(request_data, dict)
        and request_data.get("allocationScope") == "PROJECT_BATCH"
        and request_data.get("projectId") == project_id
        and isinstance(request_data.get("assignments"), list)
    )


async def _save_progress(
    client: BackendClient,
    run_id: str,
    state: dict[str, Any],
    current_step: str,
) -> dict[str, Any]:
    output = state.get("output")
    signature = hashlib.sha256(
        json.dumps(state.get("delivery", {}), sort_keys=True, default=str).encode("utf-8")
    ).hexdigest()[:20]
    return await client.update_run(
        run_id,
        {
            "status": "RUNNING",
            "state": state,
            "outputData": output if isinstance(output, dict) else {},
            "currentStep": current_step,
            "errorMessage": None,
            "eventType": "workflow:delivery_progress",
            "eventKey": f"{run_id}:delivery:{current_step}:{signature}",
        },
    )


async def advance_project_delivery(
    client: BackendClient,
    user: AuthenticatedUser,
    run: dict[str, Any],
) -> dict[str, Any]:
    run_id = run["id"]
    raw_state = run.get("state")
    state = dict(raw_state) if isinstance(raw_state, dict) else {}
    project = state.get("project")
    if not isinstance(project, dict) or not isinstance(project.get("id"), str):
        raise BackendFailure(409, "Persisted project details are missing; the delivery workflow cannot continue")

    project_id = project["id"]
    client.require_permission(user, "tasks:assign")
    state["delivery_started"] = True
    approvals = run.get("approvals", [])
    if not isinstance(approvals, list):
        approvals = []
    if any(isinstance(item, dict) and item.get("status") == "PENDING" for item in approvals):
        raise BackendFailure(409, "The workflow is waiting for an approval decision")

    output = dict(state.get("output", {})) if isinstance(state.get("output"), dict) else {}
    tasks = await client.tasks_for_project(user, project_id)

    approved_batches = [
        approval for approval in approvals
        if isinstance(approval, dict)
        and approval.get("status") == "APPROVED"
        and _assignment_batch_matches(approval, project_id)
    ]
    for approval in approved_batches:
        await client.apply_approved_assignments(user, run_id, approval["id"])
    if approved_batches:
        tasks = await client.tasks_for_project(user, project_id)

    unassigned_tasks = [
        task for task in tasks
        if task.get("status") == "TODO" and task.get("assigneeId") is None
    ]
    if unassigned_tasks:
        candidates = await client.assignment_candidates(user, project_id)
        excluded_candidates: dict[str, set[str]] = {}
        for approval in approvals:
            if (
                not isinstance(approval, dict)
                or approval.get("status") != "REJECTED"
                or not _assignment_batch_matches(approval, project_id)
            ):
                continue
            request_data = approval["requestData"]
            for assignment in request_data["assignments"]:
                if (
                    isinstance(assignment, dict)
                    and isinstance(assignment.get("taskId"), str)
                    and isinstance(assignment.get("assigneeId"), str)
                ):
                    excluded_candidates.setdefault(assignment["taskId"], set()).add(assignment["assigneeId"])

        proposal = state.get("proposal")
        tech_stack = proposal.get("tech_stack", []) if isinstance(proposal, dict) else []
        recommendations, tasks_without_candidates = recommend_assignments(
            tasks,
            candidates,
            tech_stack if isinstance(tech_stack, list) else [],
            excluded_candidates,
        )
        if recommendations:
            state["delivery"] = _delivery_summary(tasks)
            state["delivery"]["phase"] = "awaiting_resource_allocation_approval"
            state["delivery"]["next_action"] = "HR Manager must approve the project assignment batch."
            state["delivery"]["recommended_assignments"] = recommendations
            state["delivery"]["unassigned_task_ids"] = tasks_without_candidates
            state["delivery"]["availability_data_included"] = False
            output["delivery"] = state["delivery"]
            state["output"] = output
            await _save_progress(client, run_id, state, "waiting_resource_allocation_approval")
            await client.create_approval(
                run_id,
                {
                    "title": f"Developer assignments: {project.get('name', project_id)}",
                    "description": (
                        f"Review {len(recommendations)} proposed task assignment(s). Suggestions use recorded skills "
                        "and active task counts; employee availability is not available and has not been inferred."
                    ),
                    "requestType": "RESOURCE_ALLOCATION",
                    "requestData": {
                        "projectId": project_id,
                        "allocationScope": "PROJECT_BATCH",
                        "assignments": recommendations,
                    },
                },
            )
            return await client.get_run(run_id)

        state["delivery"] = _delivery_summary(tasks)
        state["delivery"]["phase"] = "awaiting_workforce"
        state["delivery"]["next_action"] = "No eligible developer is available for the remaining task assignments."
        state["delivery"]["unassigned_task_ids"] = tasks_without_candidates
        state["delivery"]["availability_data_included"] = False
        output["delivery"] = state["delivery"]
        state["output"] = output
        await _save_progress(client, run_id, state, "delivery_waiting_workforce")
        return await client.get_run(run_id)

    summary = _delivery_summary(tasks)
    state["delivery"] = summary
    output["delivery"] = summary
    state["output"] = output

    for task in tasks:
        if task.get("status") != "QA_APPROVED" or not isinstance(task.get("id"), str):
            continue
        approved_release = any(
            approval.get("status") == "APPROVED"
            and _approval_matches(
                approval,
                request_type="RELEASE",
                entity_key="taskId",
                entity_id=task["id"],
                release_scope="TASK",
            )
            for approval in approvals
            if isinstance(approval, dict)
        )
        if approved_release:
            continue

        state["delivery"]["phase"] = "awaiting_task_release_approval"
        state["delivery"]["next_action"] = f"Obtain release approval for task {task['id']}."
        output["delivery"] = state["delivery"]
        state["output"] = output
        await _save_progress(client, run_id, state, "waiting_task_release_approval")
        await client.create_approval(
            run_id,
            {
                "title": f"Release approval: {task.get('title', task['id'])}",
                "description": "Review the QA-approved task before its authorized transition to COMPLETED.",
                "requestType": "RELEASE",
                "requestData": {
                    "releaseScope": "TASK",
                    "projectId": project_id,
                    "taskId": task["id"],
                    "taskTitle": task.get("title", ""),
                },
            },
        )
        return await client.get_run(run_id)

    if not tasks:
        state["delivery"]["phase"] = "awaiting_tasks"
        state["delivery"]["next_action"] = "Add project tasks before requesting release."
        output["delivery"] = state["delivery"]
        state["output"] = output
        await _save_progress(client, run_id, state, "delivery_waiting_tasks")
        return await client.get_run(run_id)

    if not summary["all_tasks_terminal"]:
        state["delivery"]["phase"] = "awaiting_task_work"
        state["delivery"]["next_action"] = (
            "Complete assignment, development, team review, and QA through the existing task workflow."
        )
        output["delivery"] = state["delivery"]
        state["output"] = output
        await _save_progress(client, run_id, state, "delivery_waiting_tasks")
        return await client.get_run(run_id)

    approved_project_release = any(
        approval.get("status") == "APPROVED"
        and _approval_matches(
            approval,
            request_type="RELEASE",
            entity_key="projectId",
            entity_id=project_id,
            release_scope="PROJECT",
            exclude_key="taskId",
        )
        for approval in approvals
        if isinstance(approval, dict)
    )
    if not approved_project_release:
        state["delivery"]["phase"] = "awaiting_project_release_approval"
        state["delivery"]["next_action"] = "Obtain CEO release approval to close the project."
        output["delivery"] = state["delivery"]
        state["output"] = output
        await _save_progress(client, run_id, state, "waiting_project_release_approval")
        await client.create_approval(
            run_id,
            {
                "title": f"Project release: {project.get('name', project_id)}",
                "description": "Review the completed and cancelled task summary before closing this project.",
                "requestType": "RELEASE",
                "requestData": {
                    "releaseScope": "PROJECT",
                    "projectId": project_id,
                    "completedTasks": summary["completed_tasks"],
                    "cancelledTasks": summary["cancelled_tasks"],
                },
            },
        )
        return await client.get_run(run_id)

    completed_project = await client.complete_project(user, project_id)
    state["project"] = completed_project
    state["delivery"]["phase"] = "completed"
    state["delivery"]["next_action"] = None
    state["delivery"]["project_status"] = completed_project.get("status")
    proposal = state.get("proposal")
    proposal = proposal if isinstance(proposal, dict) else {}
    finance_analysis = state.get("finance_analysis")
    finance_analysis = finance_analysis if isinstance(finance_analysis, dict) else {}
    total_tasks = summary["total_tasks"]
    state["final_report"] = {
        "project_id": project_id,
        "project_name": completed_project.get("name", project.get("name")),
        "project_status": completed_project.get("status"),
        "task_summary": {
            "total": total_tasks,
            "completed": summary["completed_tasks"],
            "cancelled": summary["cancelled_tasks"],
            "completion_rate_percent": round(summary["completed_tasks"] / total_tasks * 100, 1)
            if total_tasks
            else 0,
        },
        "budget_review": {
            "requested_budget": proposal.get("budget"),
            "currency": "USD",
            "estimated_project_cost": finance_analysis.get("estimated_project_cost"),
            "assessment": finance_analysis.get("budget_assessment"),
            "risks": finance_analysis.get("risks", []),
            "actual_project_spend": None,
            "actual_spend_note": "Project-level actual expense data is not available in the finance records.",
        },
    }
    output["project"] = {
        "id": completed_project.get("id"),
        "code": completed_project.get("code"),
        "status": completed_project.get("status"),
    }
    output["delivery"] = state["delivery"]
    output["final_report"] = state["final_report"]
    state["output"] = output
    return await client.update_run(
        run_id,
        {
            "status": "COMPLETED",
            "state": state,
            "outputData": output,
            "currentStep": "delivery_completed",
            "errorMessage": None,
            "eventType": "workflow:completed",
            "eventKey": f"{run_id}:delivery-completed",
        },
    )
