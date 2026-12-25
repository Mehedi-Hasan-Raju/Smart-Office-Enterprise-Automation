import re
from dataclasses import dataclass

from app.agents.registry import AGENTS, ROLE_AGENT
from app.schemas import AuthenticatedUser
from app.tools.backend_client import BackendFailure


@dataclass(frozen=True)
class Intent:
    key: str
    workflow_name: str
    agent_name: str
    roles: frozenset[str]


INTENTS = {
    "CREATE_PROJECT": Intent(
        "CREATE_PROJECT",
        "project_creation_to_approval",
        "project_planning",
        frozenset({"CEO", "ADMIN", "PROJECT_MANAGER"}),
    ),
    "RESOURCE_ALLOCATION": Intent(
        "RESOURCE_ALLOCATION",
        "resource_allocation_analysis",
        "hr_workforce",
        frozenset({"CEO", "HR_MANAGER", "PROJECT_MANAGER", "TEAM_LEAD"}),
    ),
    "EMPLOYEE_ONBOARDING": Intent(
        "EMPLOYEE_ONBOARDING",
        "employee_onboarding_analysis",
        "hr_workforce",
        frozenset({"HR_MANAGER", "CEO", "ADMIN"}),
    ),
    "LEAVE_MANAGEMENT": Intent(
        "LEAVE_MANAGEMENT",
        "leave_management_analysis",
        "hr_workforce",
        frozenset({"HR_MANAGER", "CEO"}),
    ),
    "BUG_RESOLUTION": Intent(
        "BUG_RESOLUTION",
        "bug_resolution_analysis",
        "qa_quality",
        frozenset({"QA_ENGINEER", "TEAM_LEAD", "DEVELOPER", "PROJECT_MANAGER"}),
    ),
    "BUDGET_MONITORING": Intent(
        "BUDGET_MONITORING",
        "budget_monitoring_analysis",
        "financial_intelligence",
        frozenset({"CEO", "FINANCE_MANAGER"}),
    ),
    "PROJECT_DELAY_DETECTION": Intent(
        "PROJECT_DELAY_DETECTION",
        "project_delay_analysis",
        "analytics_intelligence",
        frozenset({"CEO", "ADMIN", "PROJECT_MANAGER", "TEAM_LEAD"}),
    ),
    "DAILY_COMPANY_REPORT": Intent(
        "DAILY_COMPANY_REPORT",
        "daily_company_report",
        "executive_intelligence",
        frozenset({"CEO", "ADMIN"}),
    ),
}


def detect_intent(message: str) -> Intent | None:
    text = message.casefold()
    patterns = (
        ("CREATE_PROJECT", r"\b(create|start|plan|propose)\b.{0,80}\b(project|website|application|app)\b"),
        ("RESOURCE_ALLOCATION", r"\b(resource allocation|allocate resources|find .*developers|staff .*project)\b"),
        ("EMPLOYEE_ONBOARDING", r"\b(onboard|onboarding|new hire)\b"),
        ("LEAVE_MANAGEMENT", r"\b(leave request|time off|vacation|leave balance)\b"),
        ("BUG_RESOLUTION", r"\b(bug|defect|regression issue)\b"),
        ("BUDGET_MONITORING", r"\b(budget|expenses|financial risk|project cost)\b"),
        ("PROJECT_DELAY_DETECTION", r"\b(delay|delayed|at risk|behind schedule|overdue)\b"),
        ("DAILY_COMPANY_REPORT", r"\b(daily report|company report|executive report)\b"),
    )
    for key, pattern in patterns:
        if re.search(pattern, text):
            return INTENTS[key]
    return None


def resolve_agent(
    user: AuthenticatedUser,
    intent: Intent | None,
    requested_agent_name: str | None = None,
):
    if requested_agent_name is not None:
        agent = AGENTS.get(requested_agent_name)
        if agent is None:
            raise BackendFailure(400, "The requested AI agent does not exist")
        if not agent.roles.intersection(user.roles):
            raise BackendFailure(403, f"Your role cannot use the {agent.title}")
        if intent is not None and intent.agent_name != agent.name:
            raise BackendFailure(400, f"This request requires the {AGENTS[intent.agent_name].title}")
        return agent

    if intent is not None:
        agent = AGENTS[intent.agent_name]
        if not intent.roles.intersection(user.roles) or not agent.roles.intersection(user.roles):
            raise BackendFailure(403, f"Your role cannot use the {agent.title}")
        return agent

    for role, agent_name in ROLE_AGENT.items():
        if role in user.roles:
            return AGENTS[agent_name]
    raise BackendFailure(403, "No AI agent is assigned to this account")
