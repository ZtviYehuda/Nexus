# Nexus (UNIT) on GCP

Phase one: `unit-backend` and `unit-frontend` on Cloud Run in `il-pol-dev-unit`, behind the
internal load balancer `lb-unit` on `ilb-ipv4-unit` (172.27.0.196, reserved by hand):
`/` → frontend, `/api/*` → backend. HTTP inside the project; HTTPS ends at the F5.
The WhatsApp service is not deployed in this phase.

| What | Where |
| --- | --- |
| Infrastructure (one-time, idempotent, `DRY_RUN=1`) | [`setup-env.sh`](setup-env.sh) |
| Cloud Run services (source of truth for the pipeline) | `backend/deploy/dev.yaml`, `frontend/deploy/dev.yaml` |

## Run (Cloud Shell)

```bash
# 1. Read-only: subnets, ilb-ipv4-unit, unit-ipv4-sql-psc (prints its IP)
infra/setup-env.sh dev check
# 2. Put that IP as POSTGRES_HOST in backend/deploy/dev.yaml, then review
DRY_RUN=1 infra/setup-env.sh dev all
# 3. Create
infra/setup-env.sh dev all
```

Both internal addresses (`ilb-ipv4-unit`, `unit-ipv4-sql-psc`) are reserved by hand; the script
only refers to them. GitLab project ID 25 is bound through WIF to protected tags only.

Secrets (generated, never printed): `POSTGRES_PASSWORD`, `SECRET_KEY`, `JWT_SECRET_KEY`,
`ENCRYPTION_KEY`, `HMAC_KEY`, `BOOTSTRAP_ADMIN_PASSWORD`. Never regenerate `ENCRYPTION_KEY` or
`HMAC_KEY` once data exists.

## Database schema

The backend loads `docker/postgres.init.sql` into an empty database on its first start
(`DB_AUTO_INIT=true`, advisory lock, one transaction), because Cloud SQL is reachable only from
inside the VPC. The first admin is `admin` with the password in `BOOTSTRAP_ADMIN_PASSWORD`.

`docker/postgres.init.sql` = `pg_dump --schema-only` of the running nexus database (2026-12-15,
82 tables) adjusted for PostgreSQL 16 and one transaction, plus the reference seed. See its header.

Code references six tables that do not exist in the running database either
(`core.employee_transfers`, `core.organization_workforce_settings`, `workforce.transfer_requests`,
`workforce_planning.daily_workforce_plans`, `.employee_daily_assignments`, `.shift_definitions`):
those code paths fail there too. `database/schema/*.sql` is outdated; only tests still read it.

## Pipeline

`.gitlab-ci.yml` uses ci-templates `@2`: a merge request runs checks and builds images, `main` runs
checks only, tag `dev-vX.Y.Z` deploys to dev, `prod-vX.Y.Z` to prod. Project jobs: `backend-test`
(pytest), `backend-schema` (applies `docker/postgres.init.sql` to Postgres 16 in one transaction) and
`release:verify-config` (stops a release while `deploy/<env>.yaml` is missing or has a `SET_*` value).

Before the first tag (GitLab project 25): protect `main`, protect tags `dev-v*` and `prod-v*`
(create: Maintainers), require pipelines to succeed.

Deviations from the standard (need DevOps agreement):
- **frontend lint off** (`lint_script: ""`): eslint reports ~950 errors, mostly `no-explicit-any` and
  `no-unused-vars`, plus 10 `react-hooks/rules-of-hooks` errors that are real bugs.
- **frontend tests off** (`test_script: ""`): there are no test files.

## Not done yet

- Application port on `shared.gnp.police.gov.il` (network team).
- prod (`il-pol-prod-unit`): `backend/deploy/prod.yaml`, `frontend/deploy/prod.yaml`, infra.
