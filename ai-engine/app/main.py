import hmac
import uuid
from typing import Any

from fastapi import FastAPI, Header, HTTPException, Request

from app.agents.registry import AGENTS, available_agents
from app.llm.provider import InvalidAgentOutput, ProviderFailure, ProviderNotConfigured, provider
from app.orchestration.intent import detect_intent, resolve_agent
from app.schemas import AuthenticatedUser, CommandRequest
from app.settings import settings
from app.tools.backend_client import BackendClient, BackendFailure
from app.workflows.analysis import build_analysis_graph
from app.workflows.common import WorkflowCancelled
from app.workflows.project_delivery import advance_project_delivery
from app.workflows.project_creation import build_project_creation_graph, persisted_project_state

app = FastAPI(
    title="SynapseOS AI Engine",
    version="2.0.0",
    description="Authenticated, role-aware AI workflows backed by the SynapseOS API.",
)


async def authenticated_context(request: Request) -> tuple[BackendClient, AuthenticatedUser]:
    if not settings.internal_secret:
        raise HTTPException(status_code=503, detail="AI Engine shared authentication is not configured")
    supplied_secret = request.headers.get("x-ai-service-key", "")
    if not hmac.compare_digest(supplied_secret.encode("utf-8"), settings.internal_secret.encode("utf-8")):
        raise HTTPException(status_code=401, detail="AI Engine authentication failed")

    authorization = request.headers.get("authorization", "")
    if not authorization.startswith("Bearer "):
        raise HTTPException(status_code=401, detail="Authentication required")

    client = BackendClient(authorization)
    try:
        user = await client.current_user()
    except BackendFailure as error:
        raise HTTPException(status_code=error.status_code, detail=str(error)) from error
    if "ai:use" not in user.permissions:
        raise HTTPException(status_code=403, detail="AI permission is required")
    return client, user


def raise_backend_error(error: BackendFailure):
    raise HTTPException(status_code=error.status_code, detail=str(error)) from error


def raise_provider_error(error: Exception):
    if isinstance(error, ProviderNotConfigured):
        raise HTTPException(status_code=503, detail=str(error)) from error
    if isinstance(error, ProviderFailure):
        raise HTTPException(status_code=502, detail=str(error)) from error
    if isinstance(error, InvalidAgentOutput):
        raise HTTPException(status_code=502, detail=str(error)) from error
    raise HTTPException(status_code=500, detail="AI workflow failed") from error


def workflow_result(
    run: dict[str, Any],
    workflow_name: str,
    agent_name: str,
    user: AuthenticatedUser,
    output: dict[str, Any] | None = None,
) -> dict[str, Any]:
    state = run.get("state")
    persisted_output = state.get("output") if isinstance(state, dict) else None
    result_output = output if output is not None else persisted_output
    if result_output is None:
        result_output = run.get("outputData")
    return {
        "status": run.get("status", "PENDING"),
        "run_id": run["id"],
        "workflow": workflow_name,
        "agent": agent_name,
        "role": next((role for role in user.roles if role in AGENTS[agent_name].roles), user.roles[0] if user.roles else ""),
        "output": result_output if isinstance(result_output, dict) else {},
        "requires_approval": run.get("status") == "WAITING_APPROVAL",
    }


async def set_workflow_failed(client: BackendClient, run_id: str, message: str):
    try:
        await client.update_run(
            run_id,
            {
                "status": "FAILED",
                "errorMessage": message[:4000],
                "eventType": "workflow:failed",
                "eventKey": f"{run_id}:failed:{uuid.uuid4()}",
            },
        )
    except BackendFailure:
        raise


async def execute_project_workflow(
    client: BackendClient,
    user: AuthenticatedUser,
    run: dict[str, Any],
    message: str,
):
    for permission in ("projects:write", "tasks:read", "tasks:create", "tasks:assign", "approvals:request"):
        client.require_permission(user, permission)
    if not settings.openai_api_key:
        raise ProviderNotConfigured("Configure OPENAI_API_KEY to run project planning")

    run_id = run["id"]
    if run.get("status") == "PENDING":
        await client.update_run(
            run_id,
            {
                "status": "RUNNING",
                "currentStep": "project_planning",
                "eventType": "workflow:started",
                "eventKey": f"{run_id}:started",
            },
        )

    state = persisted_project_state(run)
    state.update({
        "run_id": run_id,
        "message": message,
        "intent": "CREATE_PROJECT",
        "project_code": state.get("project_code", f"AI-{run_id[-10:].upper()}"),
    })
    graph = build_project_creation_graph(
        client,
        user,
        run_id,
        AGENTS["project_planning"],
        AGENTS["task_management"],
        AGENTS["hr_workforce"],
        AGENTS["financial_intelligence"],
    )
    try:
        result = await graph.ainvoke(state)
    except WorkflowCancelled:
        current = await client.get_run(run_id)
        return workflow_result(current, "project_creation_to_approval", "project_planning", user)
    except (ProviderNotConfigured, ProviderFailure, InvalidAgentOutput, BackendFailure, ValueError) as error:
        await set_workflow_failed(client, run_id, str(error))
        if isinstance(error, BackendFailure):
            raise_backend_error(error)
        raise_provider_error(error)

    if result.get("branch_failure"):
        failure = "; ".join(result["branch_failure"])
        await client.update_run(
            run_id,
            {
                "status": "FAILED",
                "errorMessage": failure[:4000],
                "eventType": "workflow:failed",
                "eventKey": f"{run_id}:branches-failed:{uuid.uuid4()}",
            },
        )
        current = await client.get_run(run_id)
        return workflow_result(current, "project_creation_to_approval", "project_planning", user)

    current = await client.get_run(run_id)
    return workflow_result(current, "project_creation_to_approval", "project_planning", user, result.get("output"))


async def execute_analysis_workflow(
    client: BackendClient,
    user: AuthenticatedUser,
    run: dict[str, Any],
    message: str,
    intent_key: str,
    workflow_name: str,
    agent_name: str,
):
    if not settings.openai_api_key:
        raise ProviderNotConfigured("Configure OPENAI_API_KEY to enable AI-generated responses")
    run_id = run["id"]
    if run.get("status") == "PENDING":
        await client.update_run(
            run_id,
            {
                "status": "RUNNING",
                "currentStep": "agent_analysis",
                "eventType": "workflow:started",
                "eventKey": f"{run_id}:started",
            },
        )
    graph = build_analysis_graph(client, user, run_id, AGENTS[agent_name], intent_key)
    try:
        result = await graph.ainvoke({"message": message, "intent": intent_key})
    except WorkflowCancelled:
        current = await client.get_run(run_id)
        return workflow_result(current, workflow_name, agent_name, user)
    except (ProviderNotConfigured, ProviderFailure, InvalidAgentOutput, BackendFailure, ValueError) as error:
        await set_workflow_failed(client, run_id, str(error))
        if isinstance(error, BackendFailure):
            raise_backend_error(error)
        raise_provider_error(error)
    current = await client.get_run(run_id)
    return workflow_result(current, workflow_name, agent_name, user, result.get("answer"))


async def continue_project_delivery(
    client: BackendClient,
    user: AuthenticatedUser,
    run: dict[str, Any],
    *,
    activate: bool,
) -> dict[str, Any]:
    client.require_permission(user, "tasks:assign")
    run_id = run["id"]
    state = dict(run.get("state")) if isinstance(run.get("state"), dict) else {}
    project = state.get("project")
    if not isinstance(project, dict) or not isinstance(project.get("id"), str):
        raise HTTPException(status_code=409, detail="Persisted project details are missing")

    if activate:
        project = await client.activate_project(user, project["id"])
        state["project"] = project
        state["delivery_started"] = True
        output = dict(state.get("output", {})) if isinstance(state.get("output"), dict) else {}
        output["project"] = {
            "id": project.get("id"),
            "code": project.get("code"),
            "status": project.get("status"),
        }
        state["output"] = output
        await client.update_run(
            run_id,
            {
                "status": "RUNNING",
                "state": state,
                "outputData": output,
                "currentStep": "delivery_waiting_tasks",
                "errorMessage": None,
                "eventType": "workflow:project_activated",
                "eventKey": f"{run_id}:project-activated",
            },
        )
        run = await client.get_run(run_id)

    advanced = await advance_project_delivery(client, user, run)
    advanced_state = advanced.get("state")
    advanced_output = advanced_state.get("output") if isinstance(advanced_state, dict) else None
    return workflow_result(
        advanced,
        "project_creation_to_approval",
        "project_planning",
        user,
        advanced_output if isinstance(advanced_output, dict) else None,
    )


@app.get("/health")
def health():
    return {"status": "ok", "service": "synapseos-ai-engine"}


@app.get("/api/v1/agents")
async def list_agents(request: Request):
    _, user = await authenticated_context(request)
    return {"agents": available_agents(user.roles)}


@app.post("/api/v1/assistant/route")
async def route_assistant(
    payload: CommandRequest,
    request: Request,
    idempotency_key: str | None = Header(default=None, alias="Idempotency-Key"),
):
    client, user = await authenticated_context(request)
    normalized_key = (idempotency_key or str(uuid.uuid4())).strip()
    if not normalized_key or len(normalized_key) > 200 or "\n" in normalized_key or "\r" in normalized_key:
        raise HTTPException(status_code=400, detail="A valid idempotency key is required")

    intent = detect_intent(payload.message)
    try:
        agent = resolve_agent(user, intent, payload.agentName)
        if intent is not None and intent.key == "CREATE_PROJECT":
            for permission in ("projects:write", "tasks:read", "tasks:create", "tasks:assign", "approvals:request"):
                client.require_permission(user, permission)
            workflow_name = intent.workflow_name
            input_data = {"message": payload.message, "intent": intent.key, "agent": agent.name}
        else:
            workflow_name = intent.workflow_name if intent is not None else "role_assistant_analysis"
            input_data = {
                "message": payload.message,
                "intent": intent.key if intent is not None else "GENERAL",
                "agent": agent.name,
            }
    except BackendFailure as error:
        raise_backend_error(error)

    if not settings.openai_api_key:
        raise HTTPException(status_code=503, detail="Configure OPENAI_API_KEY to enable AI-generated responses")

    try:
        run = await client.create_run({
            "workflowName": workflow_name,
            "idempotencyKey": normalized_key,
            "inputData": input_data,
        })
        if run.get("status") in {"WAITING_APPROVAL", "COMPLETED", "FAILED", "CANCELLED"}:
            return workflow_result(run, workflow_name, agent.name, user)
        if run.get("status") == "RUNNING":
            return workflow_result(run, workflow_name, agent.name, user)

        if intent is not None and intent.key == "CREATE_PROJECT":
            return await execute_project_workflow(client, user, run, payload.message)
        return await execute_analysis_workflow(
            client,
            user,
            run,
            payload.message,
            intent.key if intent is not None else "GENERAL",
            workflow_name,
            agent.name,
        )
    except BackendFailure as error:
        raise_backend_error(error)
    except (ProviderNotConfigured, ProviderFailure, InvalidAgentOutput) as error:
        raise_provider_error(error)


@app.post("/api/v1/assistant/workflows/{run_id}/resume")
async def resume_workflow(run_id: str, request: Request):
    client, user = await authenticated_context(request)
    try:
        run = await client.get_run(run_id)
    except BackendFailure as error:
        raise_backend_error(error)
    if run.get("status") != "RUNNING":
        raise HTTPException(status_code=409, detail="Only a running or approved workflow can be resumed")
    approvals = run.get("approvals", [])
    pending = any(isinstance(item, dict) and item.get("status") == "PENDING" for item in approvals)
    if pending:
        try:
            await client.update_run(
                run_id,
                {
                    "status": "WAITING_APPROVAL",
                    "eventType": "workflow:approval_recovered",
                    "eventKey": f"{run_id}:approval-recovered:{uuid.uuid4()}",
                },
            )
            current = await client.get_run(run_id)
        except BackendFailure as error:
            raise_backend_error(error)
        workflow_name = current.get("workflow", {}).get("name", "role_assistant_analysis")
        state = current.get("state")
        input_data = current.get("inputData")
        agent_name = state.get("agent") if isinstance(state, dict) else None
        if agent_name not in AGENTS and isinstance(input_data, dict):
            agent_name = input_data.get("agent")
        if agent_name not in AGENTS:
            raise HTTPException(status_code=409, detail="Workflow agent is not available for recovery")
        return workflow_result(current, workflow_name, agent_name, user)
    workflow_name = run.get("workflow", {}).get("name", "")
    if workflow_name == "project_creation_to_approval":
        state = run.get("state")
        project = state.get("project") if isinstance(state, dict) else None
        delivery_started = state.get("delivery_started") is True
        project_approval_approved = any(
            isinstance(item, dict)
            and item.get("status") == "APPROVED"
            and item.get("requestType") == "PROJECT"
            for item in approvals
        )
        if delivery_started:
            if not isinstance(project, dict):
                raise HTTPException(status_code=409, detail="Persisted project details are missing")
            try:
                return await continue_project_delivery(client, user, run, activate=False)
            except BackendFailure as error:
                raise_backend_error(error)
        if project_approval_approved:
            if not isinstance(project, dict):
                raise HTTPException(status_code=409, detail="Persisted project draft is missing")
            try:
                return await continue_project_delivery(client, user, run, activate=True)
            except BackendFailure as error:
                raise_backend_error(error)

    if not settings.openai_api_key:
        raise HTTPException(status_code=503, detail="Configure OPENAI_API_KEY to resume AI analysis")
    input_data = run.get("inputData")
    if not isinstance(input_data, dict) or not isinstance(input_data.get("message"), str):
        raise HTTPException(status_code=409, detail="Persisted workflow input is missing")
    if workflow_name == "project_creation_to_approval":
        return await execute_project_workflow(client, user, run, input_data["message"])
    state = run.get("state")
    agent_name = state.get("agent") if isinstance(state, dict) else input_data.get("agent")
    if agent_name not in AGENTS:
        raise HTTPException(status_code=409, detail="Workflow agent is not available for recovery")
    return await execute_analysis_workflow(
        client,
        user,
        run,
        input_data["message"],
        input_data.get("intent", "GENERAL"),
        workflow_name or "role_assistant_analysis",
        agent_name,
    )


@app.post("/api/v1/assistant/workflows/{run_id}/retry")
async def retry_workflow(run_id: str, request: Request):
    client, user = await authenticated_context(request)
    try:
        run = await client.get_run(run_id)
        if run.get("status") != "FAILED":
            raise HTTPException(status_code=409, detail="Only failed workflows can be retried")
        input_data = run.get("inputData")
        if not isinstance(input_data, dict) or not isinstance(input_data.get("message"), str):
            raise HTTPException(status_code=409, detail="Workflow input needed for retry is missing")
        workflow = run.get("workflow", {})
        approvals = run.get("approvals", [])
        if any(isinstance(item, dict) and item.get("status") == "PENDING" for item in approvals):
            await client.update_run(
                run_id,
                {
                    "status": "RUNNING",
                    "errorMessage": None,
                    "eventType": "workflow:approval_recovered",
                    "eventKey": f"{run_id}:approval-recovered:{uuid.uuid4()}",
                },
            )
            await client.update_run(
                run_id,
                {
                    "status": "WAITING_APPROVAL",
                    "currentStep": run.get("currentStep"),
                },
            )
            current = await client.get_run(run_id)
            workflow_name = workflow.get("name", "role_assistant_analysis")
            state = current.get("state")
            agent_name = state.get("agent") if isinstance(state, dict) else input_data.get("agent")
            if agent_name not in AGENTS:
                agent_name = input_data.get("agent")
            if agent_name not in AGENTS:
                raise HTTPException(status_code=409, detail="Workflow agent is not available for recovery")
            return workflow_result(current, workflow_name, agent_name, user)
        is_project_workflow = workflow.get("name") == "project_creation_to_approval"
        state = run.get("state")
        project = state.get("project") if isinstance(state, dict) else None
        delivery_started = isinstance(state, dict) and state.get("delivery_started") is True
        project_approval_approved = any(
            isinstance(item, dict)
            and item.get("status") == "APPROVED"
            and item.get("requestType") == "PROJECT"
            for item in approvals
        )
        if is_project_workflow and any(
            isinstance(item, dict)
            and item.get("requestType") in {"PROJECT", "PROJECT_PLAN", "RESOURCE_ALLOCATION", "BUDGET"}
            and item.get("status") in {"REJECTED", "CANCELLED"}
            for item in approvals
        ):
            raise HTTPException(
                status_code=409,
                detail="A rejected project-stage approval cannot be retried; submit a revised project command",
            )
        if is_project_workflow:
            required_permissions = (
                ("projects:write", "tasks:read", "tasks:assign", "approvals:request")
                if delivery_started or project_approval_approved
                else ("projects:write", "tasks:read", "tasks:create", "tasks:assign", "approvals:request")
            )
            for permission in required_permissions:
                client.require_permission(user, permission)
        else:
            state = run.get("state")
            agent_name = state.get("agent") if isinstance(state, dict) else input_data.get("agent")
            if agent_name not in AGENTS:
                raise HTTPException(status_code=409, detail="Workflow agent is not available for retry")
        needs_generation = not is_project_workflow or not (delivery_started or project_approval_approved)
        if needs_generation and not settings.openai_api_key:
            raise HTTPException(status_code=503, detail="Configure OPENAI_API_KEY before retrying AI analysis")

        await client.update_run(
            run_id,
            {
                "status": "RUNNING",
                "errorMessage": None,
                "eventType": "workflow:resumed",
                "eventKey": f"{run_id}:retry:{uuid.uuid4()}",
            },
        )
        if is_project_workflow:
            if delivery_started or project_approval_approved:
                if not isinstance(project, dict) or not isinstance(project.get("id"), str):
                    raise HTTPException(status_code=409, detail="Persisted project details are missing")
                if project_approval_approved and not delivery_started:
                    return await continue_project_delivery(client, user, run, activate=True)
                return await continue_project_delivery(client, user, run, activate=False)
            run["status"] = "RUNNING"
            return await execute_project_workflow(client, user, run, input_data["message"])
        state = run.get("state")
        agent_name = state.get("agent") if isinstance(state, dict) else input_data.get("agent")
        intent_key = input_data.get("intent", "GENERAL")
        run["status"] = "RUNNING"
        return await execute_analysis_workflow(
            client,
            user,
            run,
            input_data["message"],
            intent_key,
            workflow.get("name", "role_assistant_analysis"),
            agent_name,
        )
    except BackendFailure as error:
        raise_backend_error(error)


