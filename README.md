# SynapseOS — Software Firm Management Workspace

SynapseOS is a modular software-firm management ERP MVP. The repository contains three separate applications: a Next.js frontend, an Express/Prisma backend, and a FastAPI agent-routing service.

## Implemented in this build

### Frontend
- Minimal enterprise workspace shell with responsive navigation.
- Sign-in screen connected to the backend JWT login endpoint.
- Overview dashboard UI.
- Live API-backed Projects, Tasks, People & HR, and Approvals list pages.
- Create forms for projects, tasks, employees, and approval requests.
- Search, loading, empty and API-error states.

### Backend
- Express 5 + TypeScript API with Helmet, CORS, JSON limits and centralized error handling.
- Prisma + PostgreSQL schema.
- JWT authentication (`/auth/login`, `/auth/me`) with login rate limiting, live account/role checks and database-backed role permissions.
- Employee, project, task, approval and dashboard overview endpoints.
- Zod request validation, bcrypt password hashing, scoped project/task reads, and audit events.
- Backend-enforced task review/QA transitions and an approval history with approver-role and self-approval checks.
- Seed data for the eight company roles, permission assignments, six departments, and a local admin account.

### AI Engine
- FastAPI health endpoint and role-to-agent routing endpoint.
- Eight role-specific agent routes.
- Routing only: no LLM generation, external tools, or database writes are falsely represented as implemented. Add an LLM provider and permission-checked backend tools before enabling autonomous workflows.

## Requirements
- Node.js 20+
- PostgreSQL 15+ (or Docker Desktop)
- Python 3.11+

## Start PostgreSQL and Redis
From the repository root:

```bash
docker compose up -d postgres redis
```

If Docker is unavailable, install PostgreSQL locally and create a database named `synapseos`.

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
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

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

All endpoints except health and login require `Authorization: Bearer <token>`.

## Architecture and security notes
- Frontend, backend and AI Engine are separate applications.
- Backend module files are kept directly inside each module folder (controller/service/routes/validation/types naming convention); no unnecessary nested controller/service folders.
- The backend is the authority for authentication, authorization and database writes.
- AI Engine must call permission-checked backend APIs; it must never connect directly to PostgreSQL.
- Task status must be changed through `/tasks/:id/transitions`; direct status updates are rejected. Final task/project completion requires an approved release request tied to that entity.
- Role permissions are stored in the database and applied by API middleware. Rerun `npm run db:seed` after applying the new migration so existing roles receive permission assignments.
- This is a functional MVP foundation, not a production-complete ERP. Attendance, leave, recruitment, full QA test-case/execution flows, finance ledger, document storage, real-time sockets, background queues, refresh-token rotation, password recovery, and real LLM tool execution are not complete in this build.
- Do not expose the seeded admin password publicly or reuse it in production. Use HTTPS and a strong unique JWT secret.

## Verification
See `VERIFICATION.md` for the checks completed and the environment limitations. TypeScript/TSX syntax and AI Engine route tests passed in the packaging environment. Full Next.js/Express builds and Prisma/PostgreSQL end-to-end tests could not be run there because npm registry DNS and Docker/PostgreSQL were unavailable. Run the setup commands above on your computer and complete API, authorization and browser workflow tests before production use.
