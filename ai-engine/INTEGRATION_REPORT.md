# SynapseOS AI Engine Integration Report

## Current architecture

### Frontend

- The Next.js app routes workspace modules through `frontend/src/components/workspace-client.tsx`.
- `frontend/src/components/activity-client.tsx` contains both the Activity Log and AI Command Center.
- The AI Command Center sends requests through the Backend API client, so access and refresh tokens remain in the existing session flow.
- The screen shows persisted workflow history, steps, agent runs, retry/continue/cancel controls, and listens for existing authenticated Socket.IO business events.

### Backend and authorization

- `backend/src/app.ts` mounts versioned Express routes under `/api/v1`.
- `authenticate` verifies the JWT, loads the current active user and resolves current roles and permissions from PostgreSQL.
- `allowPermissions` is the established authorization boundary. AI commands and tools must use it; role names alone do not grant access.
- Existing APIs available for reuse include:
  - Projects: list, create, detail and update.
  - Tasks: list, create, update, transition, comments, dependencies, and a project-scoped assignment-candidate view.
  - Employees and HR: employees, skills, attendance, leave and recruitment.
  - Finance: overview, project budgets, expenses, invoices, transactions and payroll.
  - QA: test cases, runs, results and bugs.
  - Approvals, notifications, documents, audit logs and workflow operations.
- These APIs enforce permissions in their route and service layers. The AI Engine should call them with the initiating user's bearer token and must not access the database directly.

### Existing persistence and realtime

The Prisma schema already includes `Workflow`, `WorkflowRun`, `WorkflowStep`, `WorkflowEvent`, `ApprovalRequest`, `ApprovalAction`, `Agent`, `AgentTool`, `AgentRun`, `AgentExecutionLog`, `AuditLog` and `Notification`.

- `WorkflowRun.state` stores JSON state, and runs have an idempotency key and creator.
- `WorkflowStep` stores per-step status, input/output, attempts and errors.
- `WorkflowEvent` is a durable, idempotent event outbox. The backend worker retries events and emits `business:event`.
- Socket.IO authenticates users using the existing JWT, joins per-user and per-role rooms, and authorizes project-room membership.
- AI runs use the existing `WorkflowRun`, `WorkflowStep`, `WorkflowEvent`, and `AgentRun` records, with a dedicated authenticated Backend path rather than pretending to be a Project or Task.

### AI Engine

- `ai-engine/app/main.py` now authenticates each call with the Backend-only shared secret and validates the forwarded JWT against Backend `/auth/me`; it does not accept caller-supplied identity or role.
- The Engine includes ten role-focused agent definitions, intent routing, an OpenAI-compatible structured-output provider, Pydantic output validation, a permission-checked Backend client, and agent-specific read-tool allowlists. The dashboard lists only agents allowed for the signed-in roles and opens a prefilled AI workflow; the selected agent is revalidated against current roles and detected intent by the Engine.
- The project-creation LangGraph gates work in this order: Project Manager plan review, task decomposition and parallel HR/Finance analysis, HR resource-allocation approval, Finance budget approval, then final CEO project approval. Missing HR/Finance read permissions are reported as limitations; other analysis failures remain retryable.
- HR assignment recommendations use recorded Developer skills and active-task counts, not inferred availability. After final CEO approval, Backend applies the approved assignment batch transactionally, validates active Developer/project/task state, adds project membership, emits assignment events, and records idempotent application. Team Leads receive assignment notifications.
- Developer work, Team Lead review and QA remain role-owned. The workflow requests CEO release approval for each QA-approved task and a final project release approval before closing the project. After completion, workflow output includes delivery metrics and the prior Finance budget review; actual project spend is explicitly unavailable.
- After approval events, the Frontend automatically resumes project stages when the workflow owner is signed in; manual Continue remains available as recovery. This is not a server-side unattended worker, so an offline owner must resume after signing in.
- Other business intents currently produce grounded analysis and recommendations; complete onboarding/leave/bug/budget/delay execution workflows remain future work.
- `requirements.txt` now includes LangGraph and HTTPX. Redis remains absent.

## Reuse and implementation

1. Existing project, task, employee/HR, finance, QA, approval, workflow, audit, and Socket.IO modules are reused.
2. `/api/v1/ai` is the authenticated Backend gateway. The Engine secret stays server-side; the user's bearer token is forwarded only from Backend to Engine and then to permission-checked Backend tools.
3. `ai:use` is enforced by the Backend and Engine. Each tool independently checks the user's granular Backend permission.
4. Existing `WorkflowRun`, `WorkflowStep`, `WorkflowEvent`, `ApprovalRequest`, and `AgentRun` persistence are reused. Project and task `sourceKey` fields protect AI draft creation against duplicate retries; tasks can now link to milestones.
5. Workflow/agent events use the existing durable outbox and authenticated user rooms.
6. The optional OpenAI-compatible provider has explicit configuration and deterministic mocked tests. No provider request is made unless `OPENAI_API_KEY` is configured.

## Existing domain limitations to account for

- Existing APIs do not expose every proposed tool or concept. In particular, dedicated milestone/sprint/PR metadata and a universal skills/availability search API are not present in the inspected route surface.
- Project creation and task transitions already validate business rules; AI proposals must remain drafts and use those APIs rather than bypassing them.
- Approvals have required-role rules and reject self-approval. Workflow-linked approval decisions already update workflow status and emit durable events.
- No production LLM credentials or external provider configuration are assumed by this report.

## Verification state

- Backend Prisma client generation, TypeScript typecheck, and 8 Backend tests pass.
- The AI Engine's 17 deterministic tests cover role guardrails, sequential project approval gates, parallel HR/Finance analysis, permission-limited analysis, skill/workload assignment recommendations, batch approval and alternative selection after rejection, no-candidate handling, retrying a failed branch without repeating successful work, task dependency validation, release-gated delivery completion and final-report accuracy, pending-approval recovery, and rejected approval protection.
- Current checks: Prisma Client generation, Backend typecheck and 9 tests pass; Frontend typecheck passes; all 17 AI Engine tests pass.
- The new `PROJECT_PLAN` Prisma enum migration must be applied to the configured database before deploying this workflow. A live authenticated project/task creation and automatic assignment transaction have not been exercised against the database.
