from typing import Any
from urllib.parse import quote

import httpx

from app.schemas import AuthenticatedUser
from app.settings import settings


class BackendFailure(Exception):
    def __init__(self, status_code: int, message: str):
        super().__init__(message)
        self.status_code = status_code


class BackendClient:
    def __init__(self, bearer_token: str):
        self._bearer_token = bearer_token
        self._headers = {
            "Authorization": bearer_token,
            "x-ai-service-key": settings.internal_secret,
        }

    async def request(
        self,
        method: str,
        path: str,
        *,
        body: dict[str, Any] | None = None,
        idempotency_key: str | None = None,
    ) -> Any:
        if not settings.internal_secret:
            raise BackendFailure(503, "AI Engine shared authentication is not configured")
        headers = dict(self._headers)
        if idempotency_key:
            headers["Idempotency-Key"] = idempotency_key
        try:
            async with httpx.AsyncClient(timeout=settings.request_timeout_seconds) as client:
                response = await client.request(
                    method,
                    f"{settings.backend_internal_url}/{path.lstrip('/')}",
                    headers=headers,
                    json=body,
                )
                if response.status_code >= 400:
                    try:
                        payload = response.json()
                        message = payload.get("message", "Backend request failed") if isinstance(payload, dict) else "Backend request failed"
                    except ValueError:
                        message = "Backend request failed"
                    raise BackendFailure(response.status_code, str(message))
                if response.status_code == 204:
                    return None
                return response.json()
        except httpx.TimeoutException as error:
            raise BackendFailure(504, "Backend request timed out") from error
        except httpx.HTTPError as error:
            raise BackendFailure(502, "Backend is unavailable") from error

    async def current_user(self) -> AuthenticatedUser:
        data = await self.request("GET", "/auth/me")
        return AuthenticatedUser.model_validate(data)

    async def get_run(self, run_id: str) -> dict[str, Any]:
        return await self.request("GET", f"/ai/internal/workflows/{run_id}")

    async def create_run(self, body: dict[str, Any]) -> dict[str, Any]:
        return await self.request("POST", "/ai/internal/workflows", body=body)

    async def update_run(self, run_id: str, body: dict[str, Any]) -> dict[str, Any]:
        return await self.request("PATCH", f"/ai/internal/workflows/{run_id}", body=body)

    async def update_step(self, run_id: str, body: dict[str, Any]) -> dict[str, Any]:
        return await self.request("POST", f"/ai/internal/workflows/{run_id}/steps", body=body)

    async def create_agent_run(self, run_id: str, body: dict[str, Any]) -> dict[str, Any]:
        return await self.request("POST", f"/ai/internal/workflows/{run_id}/agents", body=body)

    async def update_agent_run(self, agent_run_id: str, body: dict[str, Any]) -> dict[str, Any]:
        return await self.request("PATCH", f"/ai/internal/agent-runs/{agent_run_id}", body=body)

    async def create_approval(self, run_id: str, body: dict[str, Any]) -> dict[str, Any]:
        return await self.request("POST", f"/ai/internal/workflows/{run_id}/approvals", body=body)

    async def apply_approved_assignments(
        self,
        user: AuthenticatedUser,
        run_id: str,
        approval_id: str,
    ) -> dict[str, Any]:
        self.require_permission(user, "tasks:assign")
        result = await self.request(
            "POST",
            f"/ai/internal/workflows/{run_id}/actions/assignments",
            body={"approvalId": approval_id},
        )
        if not isinstance(result, dict):
            raise BackendFailure(502, "Backend returned an invalid assignment result")
        return result

    def require_permission(self, user: AuthenticatedUser, permission: str):
        if permission not in user.permissions:
            raise BackendFailure(403, f"Permission required: {permission}")

    async def projects(self, user: AuthenticatedUser) -> list[dict[str, Any]]:
        self.require_permission(user, "projects:read")
        result = await self.request("GET", "/projects")
        return result if isinstance(result, list) else []

    async def tasks(self, user: AuthenticatedUser) -> list[dict[str, Any]]:
        self.require_permission(user, "tasks:read")
        result = await self.request("GET", "/tasks")
        return result if isinstance(result, list) else []

    async def employees(self, user: AuthenticatedUser) -> list[dict[str, Any]]:
        self.require_permission(user, "employees:read")
        result = await self.request("GET", "/employees")
        return result if isinstance(result, list) else []

    async def assignment_candidates(
        self,
        user: AuthenticatedUser,
        project_id: str,
    ) -> list[dict[str, Any]]:
        self.require_permission(user, "tasks:assign")
        result = await self.request(
            "GET",
            f"/tasks/assignment-candidates?projectId={quote(project_id, safe='')}",
        )
        if not isinstance(result, list) or any(not isinstance(item, dict) for item in result):
            raise BackendFailure(502, "Backend returned an invalid assignment candidate list")
        return result

    async def finance_overview(self, user: AuthenticatedUser) -> dict[str, Any]:
        self.require_permission(user, "finance:read")
        result = await self.request("GET", "/finance/overview")
        return result if isinstance(result, dict) else {}

    async def create_project(self, user: AuthenticatedUser, body: dict[str, Any]) -> dict[str, Any]:
        self.require_permission(user, "projects:write")
        return await self.request("POST", "/projects", body=body)

    async def create_task(
        self,
        user: AuthenticatedUser,
        body: dict[str, Any],
        idempotency_key: str,
    ) -> dict[str, Any]:
        self.require_permission(user, "tasks:create")
        return await self.request("POST", "/tasks", body=body, idempotency_key=idempotency_key)

    async def add_task_dependency(
        self,
        user: AuthenticatedUser,
        task_id: str,
        depends_on_id: str,
    ) -> dict[str, Any]:
        self.require_permission(user, "tasks:assign")
        return await self.request(
            "POST",
            f"/tasks/{task_id}/dependencies",
            body={"dependsOnId": depends_on_id},
        )

    async def activate_project(self, user: AuthenticatedUser, project_id: str) -> dict[str, Any]:
        self.require_permission(user, "projects:write")
        return await self.request(
            "PATCH",
            f"/projects/{project_id}",
            body={"status": "ACTIVE"},
        )

    async def tasks_for_project(self, user: AuthenticatedUser, project_id: str) -> list[dict[str, Any]]:
        self.require_permission(user, "tasks:read")
        result = await self.request("GET", f"/tasks?projectId={quote(project_id, safe='')}")
        if not isinstance(result, list) or any(not isinstance(task, dict) for task in result):
            raise BackendFailure(502, "Backend returned an invalid project task list")
        return result

    async def complete_project(self, user: AuthenticatedUser, project_id: str) -> dict[str, Any]:
        self.require_permission(user, "projects:write")
        result = await self.request(
            "PATCH",
            f"/projects/{project_id}",
            body={"status": "COMPLETED"},
        )
        if not isinstance(result, dict):
            raise BackendFailure(502, "Backend returned an invalid project update")
        return result
