from dataclasses import dataclass
from typing import Any

from app.agents.registry import AgentDefinition
from app.schemas import AuthenticatedUser
from app.tools.backend_client import BackendClient


@dataclass(frozen=True)
class ToolDefinition:
    name: str
    description: str
    permission: str
    read_only: bool


TOOLS = {
    "projects": ToolDefinition("projects", "Read projects visible to the authenticated user.", "projects:read", True),
    "tasks": ToolDefinition("tasks", "Read tasks visible to the authenticated user.", "tasks:read", True),
    "employees": ToolDefinition("employees", "Read employee records authorized for the user.", "employees:read", True),
    "finance_overview": ToolDefinition("finance_overview", "Read the authorized finance overview.", "finance:read", True),
    "audit": ToolDefinition("audit", "Read audit events authorized for the user.", "audit:read", True),
    "qa": ToolDefinition("qa", "Read bugs and quality records visible to the user.", "qa:read", True),
}


def requested_tools(message: str, agent: AgentDefinition, intent_key: str | None = None) -> list[str]:
    text = message.casefold()
    selected: list[str] = []
    if intent_key in {"PROJECT_DELAY_DETECTION", "DAILY_COMPANY_REPORT"}:
        selected.extend(["projects", "tasks"])
    if intent_key == "DAILY_COMPANY_REPORT":
        selected.extend(["employees", "qa"])
    if intent_key in {"RESOURCE_ALLOCATION", "EMPLOYEE_ONBOARDING", "LEAVE_MANAGEMENT"}:
        selected.append("employees")
    if intent_key in {"BUDGET_MONITORING", "DAILY_COMPANY_REPORT"}:
        selected.append("finance_overview")
    if intent_key == "BUG_RESOLUTION":
        selected.extend(["tasks", "qa"])
    if any(word in text for word in ("project", "deadline", "milestone", "delivery", "delay", "risk")):
        selected.extend(["projects", "tasks"])
    if any(word in text for word in ("task", "blocked", "sprint", "bug", "test", "qa")):
        selected.append("tasks")
    if any(word in text for word in ("employee", "developer", "skill", "workload", "staff", "team")):
        selected.append("employees")
    if any(word in text for word in ("budget", "finance", "expense", "revenue", "cost")):
        selected.append("finance_overview")
    if any(word in text for word in ("security", "permission", "login", "audit", "access")):
        selected.append("audit")
    if any(word in text for word in ("bug", "test", "quality", "qa")):
        selected.append("qa")
    return list(dict.fromkeys(tool for tool in selected if tool in agent.tools))


async def execute_tool(
    name: str,
    client: BackendClient,
    user: AuthenticatedUser,
) -> Any:
    definition = TOOLS[name]
    client.require_permission(user, definition.permission)
    if name == "projects":
        rows = await client.projects(user)
        return [
            {
                key: item.get(key)
                for key in ("id", "code", "name", "status", "dueDate", "budget", "_count")
                if key in item
            }
            for item in rows
        ]
    if name == "tasks":
        rows = await client.tasks(user)
        return [
            {
                key: item.get(key)
                for key in ("id", "title", "status", "priority", "dueDate", "projectId", "assigneeId")
                if key in item
            }
            for item in rows
        ]
    if name == "employees":
        rows = await client.employees(user)
        skill_counts: dict[str, int] = {}
        for employee in rows:
            skills = employee.get("skills", [])
            if not isinstance(skills, list):
                continue
            for item in skills:
                skill = item.get("skill") if isinstance(item, dict) else None
                label = skill.get("name") if isinstance(skill, dict) else None
                if isinstance(label, str):
                    skill_counts[label] = skill_counts.get(label, 0) + 1
        return {
            "employee_count": len(rows),
            "skill_counts": skill_counts,
            "availability_data_included": False,
            "personal_data_excluded": True,
        }
    if name == "finance_overview":
        return await client.finance_overview(user)
    if name == "audit":
        client.require_permission(user, "audit:read")
        result = await client.request("GET", "/admin/audit?take=50")
        rows = result if isinstance(result, list) else []
        return [
            {
                key: item.get(key)
                for key in ("action", "entityType", "createdAt", "metadata")
                if key in item
            }
            for item in rows
            if isinstance(item, dict)
        ]
    if name == "qa":
        client.require_permission(user, "qa:read")
        result = await client.request("GET", "/qa/bugs")
        rows = result if isinstance(result, list) else []
        return [
            {
                key: item.get(key)
                for key in ("id", "title", "severity", "status", "projectId", "taskId", "createdAt")
                if key in item
            }
            for item in rows
            if isinstance(item, dict)
        ]
    raise ValueError(f"Unknown AI tool: {name}")
