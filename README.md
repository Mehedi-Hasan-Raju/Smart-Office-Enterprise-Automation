# SynapseOS — Software Firm Management Workspace

SynapseOS is a modular software-firm management ERP MVP. The repository contains three separate applications: a Next.js frontend, an Express/Prisma backend, and a FastAPI AI workflow service.

## Implemented in this build

### Frontend
- Responsive, role-aware workspace navigation with workspace search and notifications.
- Sign-in through the backend with access-token refresh, protected routes, and sign-out.
- Live, role-scoped dashboard counts, project summaries and task views; no sample company data is presented as live.
- API-backed Projects, Tasks, People & HR, Approvals, QA, Finance, Workflows, Documents, Activity, AI routing and Settings modules.
- Project and task lifecycle actions, task comments/dependencies, leave decisions, QA test results and bug tracking.
- Finance budgets/expenses/invoices/transactions/payroll, with approved-budget and role-based action checks surfaced in the UI.
- Workflow-run controls, searchable documents, audit history, department/company administration, user/role permissions and agent/tool configuration.
- Reusable forms, loading/empty/error states, responsive tables and permission-aware actions.

### Backend
- Express 5 + TypeScript API with Helmet, CORS, JSON limits and centralized error handling.
- Prisma 7 + PostgreSQL schema, migrations, and seed.
- JWT authentication (`/auth/login`, `/auth/me`) with login rate limiting, live account/role checks and database-backed role permissions.
- Employee, project, task, approval, dashboard, HR, QA, finance, workflow, notification, document retrieval, company/department, agent configuration and admin endpoints.
- Zod 4 request validation, bcrypt password hashing, refresh-token rotation, project/task scope checks, and audit events.
- Backend-enforced task review/QA transitions and an approval history with approver-role and self-approval checks.
- Durable PostgreSQL workflow-event outbox with polling delivery and authenticated Socket.IO rooms (no Redis dependency).
- Seed data for company roles, permission assignments, departments, and a local admin account.

### AI Engine
- FastAPI service with ten role-focused agent definitions and a default agent mapping for the eight built-in roles.
- LangGraph workflows for project planning and gated project creation, plus permission-scoped analysis for HR, finance, QA, executive reporting, delivery risks and other supported intents.
- OpenAI-compatible structured-output provider; it can use a hosted provider or a local Ollama endpoint.
- Analysis agents use allowlisted, read-only Backend tools. Project creation and approved assignment actions are performed through permission-checked Backend APIs, never by direct AI access to PostgreSQL.
- Human approval gates remain in place for project plans, resource allocation, budgets, final project approval and release. AI does not approve requests, run QA tests, make payments or perform developer work.

## Requirements
- Node.js 20+
- PostgreSQL 15+ (or Docker Desktop)
- Python 3.11+

## Start PostgreSQL
From the repository root:

```bash
docker compose up -d postgres
```

If Docker is unavailable, install PostgreSQL locally and create a database named `synapseos`.
If you use the configured Neon database, you do not need to run PostgreSQL locally.

## Start the backend (Windows PowerShell)

```powershell
cd backend
Copy-Item .env.example .env
# Edit .env if your PostgreSQL username/password or port differs.
npm install
npx prisma generate
npx prisma migrate dev
npm run db:seed
npm run dev
```

Backend: `http://localhost:5000`  
Health: `http://localhost:5000/api/v1/health`

Local seed login:
- Email: `admin@synapseos.local`
- Password: `ChangeMe123!`

Change the seed credentials before using real data. You can override them with `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` before running the seed.

## Start the frontend
Open another terminal:

```powershell
cd frontend
Copy-Item .env.example .env.local
npm install
npm run dev
```

Frontend: `http://localhost:3000`  
Sign in using the local seed credentials above.

## Start the AI Engine
Open another terminal:

```powershell
cd ai-engine
Copy-Item .env.example .env
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Configure `BACKEND_INTERNAL_URL` and `AI_ENGINE_INTERNAL_SECRET` in `ai-engine\.env`. The same internal secret must be set as `AI_ENGINE_INTERNAL_SECRET` in `backend\.env`; configure the Backend's `AI_ENGINE_URL` to point to this Engine.

Configure `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL` for an OpenAI-compatible provider. For local Ollama, use its OpenAI-compatible `/v1` endpoint and the model installed in Ollama. The Engine currently requires `OPENAI_API_KEY` to be non-empty even when using Ollama; keep provider credentials server-side and never put them in the frontend.

AI health: `http://localhost:8000/health`  
Agent list: `http://localhost:8000/api/v1/agents`

## API summary

| Method | Endpoint | Purpose |
|---|---|---|
| POST | `/api/v1/auth/login` | JWT login |
| GET | `/api/v1/auth/me` | Current user |
| GET, POST | `/api/v1/projects` | List/create projects |
| GET | `/api/v1/projects/:id` | Project detail |
| PATCH | `/api/v1/projects/:id` | Update project |
| GET, POST | `/api/v1/tasks` | List/create tasks |
| PATCH, DELETE | `/api/v1/tasks/:id` | Update task details/delete an unstarted task |
| POST | `/api/v1/tasks/:id/transitions` | Apply an authorized task lifecycle transition |
| GET, POST | `/api/v1/employees` | List/create employees |
| PATCH | `/api/v1/employees/:id` | Update employee |
| GET, POST | `/api/v1/approvals` | List/create approval requests |
| PATCH | `/api/v1/approvals/:id/decision` | Approve/reject request |
| GET | `/api/v1/dashboard/overview` | Dashboard counts |
| GET, POST | `/api/v1/hr/attendance`, `/api/v1/hr/leaves` | Attendance and leave management |
| GET, POST | `/api/v1/qa/test-cases`, `/api/v1/qa/test-runs` | QA cases and test runs |
| GET, POST | `/api/v1/finance/expenses`, `/api/v1/finance/invoices` | Finance records |
| GET, POST | `/api/v1/workflows`, `/api/v1/workflows/:id/runs` | Workflow definitions and idempotent runs |
| GET, PATCH | `/api/v1/notifications` | User notifications and preferences |
| GET, POST | `/api/v1/documents`, `/api/v1/documents/search` | Project-scoped documents and keyword retrieval |
| GET, POST | `/api/v1/admin/departments`, `/api/v1/admin/agents` | Department and agent configuration |
| GET | `/api/v1/admin/audit` | Audit history (administrator only) |
| GET | `/api/v1/ai/agents` | List agents available to the authenticated user's roles |
| POST | `/api/v1/ai/command` | Submit an AI command |
| GET | `/api/v1/ai/workflows`, `/api/v1/ai/workflows/:id` | List workflow runs and inspect a run |
| POST | `/api/v1/ai/workflows/:id/resume`, `/api/v1/ai/workflows/:id/retry`, `/api/v1/ai/workflows/:id/cancel` | Continue, retry or cancel a workflow |

All endpoints except health and login require `Authorization: Bearer <token>`.

## Architecture and security notes
- Frontend, backend and AI Engine are separate applications.
- Backend module files are kept directly inside each module folder (controller/service/routes/validation/types naming convention); no unnecessary nested controller/service folders.
- The backend is the authority for authentication, authorization and database writes.
- AI Engine must call permission-checked backend APIs; it must never connect directly to PostgreSQL.
- Task status must be changed through `/tasks/:id/transitions`; direct status updates are rejected. Final task/project completion requires an approved release request tied to that entity.
- Role permissions are stored in the database and applied by API middleware. Rerun `npm run db:seed` after applying the new migration so existing roles receive permission assignments.
- Workflow events are persisted in PostgreSQL and processed by a background poller. No Redis service or Redis URL is needed; Socket.IO delivers events to clients connected to this backend instance.
- `/api/v1/health` reports PostgreSQL status.
- Workflow approvals and admin role/permission changes are audit-logged; a permission-change approval can be consumed only once.
- Documents currently use PostgreSQL text and chunk-based keyword retrieval; object storage, vector embeddings and semantic retrieval are not configured.
- The AI Engine authenticates through the Backend using the user's bearer token and a server-to-server shared secret. It does not connect directly to PostgreSQL. Read-only analysis tools check the user's Backend permissions; project creation and assignment writes use separately permission-checked Backend operations and approval gates.
- AI provider configuration is server-side. The default provider is OpenAI-compatible; `OPENAI_BASE_URL` and `OPENAI_MODEL` can target a compatible service such as local Ollama. A non-empty `OPENAI_API_KEY` is currently required by the Engine even for local Ollama.
- Assignment recommendations use recorded skills and active-task counts; employee availability is not exposed to the Engine and is not inferred. Resource allocation requires human approval before assignments are applied.
- Project plan, resource allocation, budget, final project and release decisions remain human approvals. Development, Team Lead review and QA execution remain role-owned actions.
- The expanded `20261225010000_business_modules` migration is applied to the confirmed development database. For another environment, verify its target and backup before applying migrations.
- Do not expose the seeded admin password publicly or reuse it in production. Use HTTPS and a strong unique JWT secret.

## Verification
See `VERIFICATION.md` for the checks completed and the environment limitations. Run API, authorization and browser workflow tests before production use.
