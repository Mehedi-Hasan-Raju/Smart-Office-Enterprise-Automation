# SynapseOS AI Engine

The AI Engine is a FastAPI service behind the authenticated SynapseOS Backend gateway. It never connects directly to PostgreSQL and never trusts a role or user ID from a browser request.

## Local setup

1. Apply the pending Backend Prisma migrations while PostgreSQL is reachable:

   ```powershell
   Set-Location ..\backend
   npx prisma migrate dev
   ```

2. Set `AI_ENGINE_URL` and `AI_ENGINE_INTERNAL_SECRET` in `backend\.env`. Set the **same secret** in `ai-engine\.env`. Generate a unique value of at least 32 characters; do not use the example placeholder in a deployed environment.
3. Configure `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL` in `ai-engine\.env` for an organization-approved OpenAI-compatible provider. The API key is server-side only. Requests can contain project requirements and permission-scoped operational data; use an approved provider and data-handling policy. With no key, AI generation fails explicitly with HTTP 503.
4. Install and start the Engine:

   ```powershell
   Set-Location ..\ai-engine
   python -m venv .venv
   .\.venv\Scripts\Activate.ps1
   python -m pip install -r requirements.txt
   python -m uvicorn app.main:app --reload --port 8000
   ```

The Engine's `/health` endpoint is public for health checks. All other API routes require both the Backend-to-Engine shared secret and a user access token that the Backend validates.

## Implemented behavior

- Ten role-focused agent definitions are listed on the dashboard for the signed-in user's roles. Selecting an agent opens the AI command center with a role-specific starter request; both Backend validation and Engine role/intent checks guard the selected agent.
- Commands are classified into project creation, resource allocation, onboarding, leave, bug resolution, budget monitoring, project delay, daily report, or role-specific analysis.
- Analysis reads only existing Backend APIs that are both on the selected agent's allowlist and authorized for the current user. Employee responses omit names and email addresses. No company analytics are fabricated.
- Project creation pauses for Project Manager plan review before task decomposition, then collects HR resource-allocation approval, Finance budget approval, and final CEO project approval in that order. The project remains `PLANNING` until the final CEO approval.
- HR/Finance analysis branches that are unavailable because the initiating role lacks those read permissions are reported as limitations instead of blocking the project proposal. Other branch failures remain explicit and retryable.
- HR assignment recommendations use recorded Developer skills and current active-task counts; availability is explicitly unknown. The approved batch is applied atomically by Backend only after final CEO project approval, and Team Leads receive assignment notifications.
- Developer work, Team Lead review, and QA transitions remain role-owned actions. The workflow requests CEO release approval for each QA-approved task, then a final project release approval after every task is completed or explicitly cancelled. After the final release, the project is completed and a finance/delivery report is saved with the workflow output; project-level actual spend is marked unavailable rather than inferred.
- Project and task drafts use source keys so a retry after a lost response does not duplicate those records. Task dependencies are validated and saved through the existing Backend API.
- Workflow state, step records, agent runs, approvals, audit entries, and durable events use the existing Backend/PostgreSQL models. When the workflow owner is signed in, the Frontend resumes approved project stages automatically after the Backend approval event; manual Continue remains available as a recovery path. A user can retry a failed workflow or continue a persisted running workflow after service restart. Socket.IO updates are delivered by the existing authenticated Backend.
- No Redis, direct AI database access, browser-held service secret, AI approval, payment, permission mutation, or production deployment is used.

## API usage

The browser uses the Backend gateway:

- `POST /api/v1/ai/command`
- `GET /api/v1/ai/agents`
- `GET /api/v1/ai/workflows`
- `GET /api/v1/ai/workflows/:id`
- `POST /api/v1/ai/workflows/:id/resume`
- `POST /api/v1/ai/workflows/:id/retry`
- `POST /api/v1/ai/workflows/:id/cancel`

Engine routes are private and are called only by that gateway.

## Validation

```powershell
Set-Location ..\ai-engine
.\.venv\Scripts\python.exe -m unittest discover -s tests -v
```

Backend schema validation and tests:

```powershell
Set-Location ..\backend
npm run db:generate
npm run typecheck
npm test
```

## Current limitations

- Development, Team Lead review, and QA execution remain role-owned actions; the AI does not simulate or fabricate their status transitions.
- Resource, onboarding, leave, bug, budget, delay, and daily-report intents produce permission-scoped analysis; they do not execute the full business workflows described in the original specification.
- The existing Employee API does not expose availability, so HR recommendations state that availability is unknown instead of guessing.
- Approved project stages resume automatically while the workflow owner is signed in. Offline recovery remains user-triggered from the AI Command Center; there is no background AI workflow scheduler or automatic stale-run reaper.
- Live LLM, PostgreSQL migration, and end-to-end Backend validation require approved provider credentials and a reachable configured database.
