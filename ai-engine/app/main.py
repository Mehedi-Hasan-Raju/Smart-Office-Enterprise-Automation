from datetime import datetime, timezone
from typing import Literal
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="SynapseOS AI Engine", version="1.0.0", description="Role-aware agent routing API. Connect an LLM provider to enable generated reasoning.")

ROLE_AGENTS = {
    "CEO": "executive_intelligence", "ADMIN": "admin_security", "HR_MANAGER": "hr_workforce",
    "PROJECT_MANAGER": "project_planning", "TEAM_LEAD": "team_coordination",
    "DEVELOPER": "developer_assistant", "QA_ENGINEER": "qa_quality", "FINANCE_MANAGER": "financial_intelligence",
}

class AgentRequest(BaseModel):
    message: str = Field(min_length=2, max_length=4000)
    user_id: str = Field(min_length=1)
    role: Literal["CEO", "ADMIN", "HR_MANAGER", "PROJECT_MANAGER", "TEAM_LEAD", "DEVELOPER", "QA_ENGINEER", "FINANCE_MANAGER"]
    context: dict = Field(default_factory=dict)

@app.get("/health")
def health():
    return {"status": "ok", "service": "synapseos-ai-engine", "timestamp": datetime.now(timezone.utc).isoformat()}

@app.get("/api/v1/agents")
def list_agents():
    return {"agents": [{"role": role, "agent": agent} for role, agent in ROLE_AGENTS.items()]}

@app.post("/api/v1/assistant/route")
def route_assistant(payload: AgentRequest):
    agent = ROLE_AGENTS.get(payload.role)
    if not agent:
        raise HTTPException(status_code=403, detail="No agent is assigned to this role")
    # Routing only: no tools are executed and no database writes occur in this service.
    return {
        "status": "routed", "run_id": None, "agent": agent, "role": payload.role,
        "user_id": payload.user_id, "message": payload.message,
        "context_keys": list(payload.context.keys()), "requires_approval": True,
        "notice": "Agent routing is active. Connect an LLM provider and permission-checked backend tools for full AI execution.",
        "created_at": datetime.now(timezone.utc).isoformat(),
    }
