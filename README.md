# Nexus / UNIT — Workforce Management System

Hebrew (RTL) workforce management system: employee roster, attendance & daily status,
scheduling, transfers, internal messaging, WhatsApp broadcasts, reports/analytics and a
support workspace for administrators. Installable as a PWA with Web Push notifications.

## Repository layout

| Path | What it is |
|---|---|
| `backend/` | Flask API (Python 3.11, psycopg2 + raw SQL, JWT auth). Entry point: `backend/run.py` → `app/__init__.py:create_app` |
| `backend/app/modules/` | Domain modules: `security`, `workforce`, `organization`, `workforce_schedule`, `transfers`, `notifications`, `messaging`, `admin`, `analytics`, `reports`, `audit`, `feedback`, `support`, `intelligence` |
| `backend/tests/` | Pytest suite (DB pool is mocked; no live database needed, except `test_notifications_db.py`, which is skipped without `TEST_DATABASE_URL`) |
| `backend/scripts/` | Scripts that fill a development database with sample data |
| `frontend/` | React 19 + Vite 7 + Tailwind v4 + shadcn/Radix SPA (PWA) |
| `whatsapp-service/` | Node service that bridges WhatsApp messaging |
| `database/schema/` | PostgreSQL schema, indexes, triggers, RLS policies and seed data |
| `docker/`, `docker-compose.yml` | Local container stack (Postgres, backend, WhatsApp service, frontend) |
| `infra/setup-env.sh`, `backend/deploy/`, `frontend/deploy/` | GCP infrastructure (run once, Cloud Shell) and Cloud Run service definitions; see `infra/README.md` |
| `vercel.json` | Vercel deployment of the frontend; `/api/*` is proxied to the backend |
| `docs/` | Domain, API, UI and design-system documentation |
| `.agents/AGENTS.md` | UI rules every frontend change must follow |

## Running locally

```bash
# 1. Configuration
cp .env.example .env            # then edit values

# 2. Backend (http://localhost:5000)
cd backend
python -m venv venv && venv/Scripts/pip install -r requirements.txt   # Windows
venv/Scripts/python run.py

# 3. Frontend (http://localhost:5173, proxies /api → :5000)
cd frontend
npm install --legacy-peer-deps
npm run dev
```

Or run everything with `docker compose up --build`.

## Checks

```bash
cd backend && venv/Scripts/python -m pytest -q
cd frontend && npx tsc -b && npm run lint
```

## Security notes

- Never commit `.env`, TLS keys (`*.key`, `*.crt`), databases or `backend/app/uploads/` — they are git-ignored.
- In production (`FLASK_ENV=production`) the backend refuses to start without real `SECRET_KEY` / `JWT_SECRET_KEY`.
- On a new installation set `INITIAL_ADMIN_PASSWORD` (8+ characters). Without it no `admin` account is created.
- Five failed logins lock an account for 15 minutes.
- Password reset by email needs `SMTP_HOST` / `SMTP_USER`. Without them it is disabled in production;
  in development the code is written to the backend log, never to the response.
- Existing databases: run the files in `database/migrations/` in order, before starting the new version.
- `JOBS_TOKEN` (optional) lets a scheduler send reminders when nobody is online. It is a secret; see `infra/README.md`.
- Cross-origin access is limited to `CORS_ORIGINS` (see `.env.example`).

More detail: [docs/installation_guide.md](docs/installation_guide.md),
[docs/architecture.md](docs/architecture.md), [docs/api_documentation.md](docs/api_documentation.md),
[docs/developer_guide.md](docs/developer_guide.md).
