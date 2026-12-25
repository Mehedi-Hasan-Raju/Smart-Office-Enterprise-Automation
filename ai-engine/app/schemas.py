from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, model_validator


class CommandRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    message: str = Field(min_length=2, max_length=4000)
    agentName: str | None = Field(default=None, min_length=2, max_length=120)


class AuthenticatedUser(BaseModel):
    id: str
    name: str
    email: str
    roles: list[str]
    permissions: list[str]


class MilestoneProposal(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    offset_days: int = Field(ge=1, le=3650)


class ProjectProposal(BaseModel):
    name: str = Field(min_length=2, max_length=180)
    description: str = Field(min_length=2, max_length=5000)
    duration_days: int = Field(ge=1, le=3650)
    budget: float | None = Field(default=None, ge=0)
    tech_stack: list[str] = Field(default_factory=list, max_length=30)
    milestones: list[MilestoneProposal] = Field(min_length=1, max_length=20)
    risks: list[str] = Field(default_factory=list, max_length=20)
    assumptions: list[str] = Field(default_factory=list, max_length=20)

    @model_validator(mode="after")
    def milestones_fit_duration(self):
        if any(milestone.offset_days > self.duration_days for milestone in self.milestones):
            raise ValueError("Milestones cannot extend past the estimated project duration")
        return self


class TaskProposal(BaseModel):
    title: str = Field(min_length=2, max_length=180)
    description: str = Field(min_length=2, max_length=4000)
    priority: Literal["LOW", "MEDIUM", "HIGH", "URGENT"] = "MEDIUM"
    milestone_index: int = Field(ge=0)
    offset_days: int = Field(ge=1, le=3650)
    dependencies: list[int] = Field(default_factory=list, max_length=30)


class TaskBreakdown(BaseModel):
    tasks: list[TaskProposal] = Field(min_length=1, max_length=100)

    @model_validator(mode="after")
    def validate_dependencies(self):
        graph: dict[int, list[int]] = {}
        for index, task in enumerate(self.tasks):
            if task.milestone_index >= 20:
                raise ValueError("Invalid milestone index")
            for dependency in task.dependencies:
                if dependency < 0 or dependency >= len(self.tasks) or dependency == index:
                    raise ValueError("Task dependencies must reference a different task in this plan")
            graph[index] = task.dependencies

        visited: set[int] = set()
        active: set[int] = set()

        def visit(task_index: int):
            if task_index in active:
                raise ValueError("Task dependencies cannot contain cycles")
            if task_index in visited:
                return
            active.add(task_index)
            for dependency in graph[task_index]:
                visit(dependency)
            active.remove(task_index)
            visited.add(task_index)

        for task_index in graph:
            visit(task_index)
        return self


class ResourceAnalysis(BaseModel):
    matching_skill_counts: dict[str, int] = Field(default_factory=dict)
    recommendation: str = Field(min_length=2, max_length=4000)
    constraints: list[str] = Field(default_factory=list, max_length=20)
    requires_human_review: bool = True


class BudgetAnalysis(BaseModel):
    requested_budget: float | None = Field(default=None, ge=0)
    budget_assessment: str = Field(min_length=2, max_length=4000)
    risks: list[str] = Field(default_factory=list, max_length=20)
    estimated_project_cost: float | None = Field(default=None, ge=0)
    requires_human_review: bool = True


class AssistantAnswer(BaseModel):
    answer: str = Field(min_length=2, max_length=8000)
    evidence: list[str] = Field(default_factory=list, max_length=30)
    recommendations: list[str] = Field(default_factory=list, max_length=30)
    limitations: list[str] = Field(default_factory=list, max_length=20)


class WorkflowCommandResult(BaseModel):
    status: str
    run_id: str
    workflow: str
    agent: str
    role: str
    output: dict[str, object] = Field(default_factory=dict)
    requires_approval: bool = False


