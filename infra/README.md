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
inside the VPC. The first admin is `admin`; its password is the secret `BOOTSTRAP_ADMIN_PASSWORD`, given to the
backend as `INITIAL_ADMIN_PASSWORD`, and must be changed at first login.

`docker/postgres.init.sql` is generated from `database/schema/*.sql` by `database/build_init.py`
(a test checks they match). The `backend-schema` CI job proves it loads on PostgreSQL 16 in one
transaction.

An existing database does not get later changes this way: run the new files in `database/migrations/`
in order **before** deploying the version that needs them. `005_statuses_and_reset_codes.sql` creates
`security.password_reset_codes`; without it every password reset by email fails.

## Reminders when nobody is online

The reminders (missing morning report, long sick leave) are checked while someone has the app open.
For the rest of the time, a scheduler calls `POST /api/notifications/jobs/run` with the header
`X-Jobs-Token`, which must equal the backend's `JOBS_TOKEN`. Without `JOBS_TOKEN` the address answers
404 and the rest of the app works as usual. Calling it often is safe: each reminder is sent once, and
only between 07:00 and 20:00 Israel time.

`JOBS_TOKEN` is a secret. It lives in Secret Manager, and `backend/deploy/<env>.yaml` only refers to it.
`setup-env.sh` does not create it. Once, in Cloud Shell:

```bash
PROJECT=il-pol-dev-unit
REGION=me-west1

# 1. Create the secret and let the backend read it
openssl rand -hex 32 | tr -d '\n' | gcloud secrets create JOBS_TOKEN --project="$PROJECT" \
  --replication-policy=user-managed --locations="$REGION" --data-file=-
gcloud secrets add-iam-policy-binding JOBS_TOKEN --project="$PROJECT" \
  --member="serviceAccount:cr-unit-app@${PROJECT}.iam.gserviceaccount.com" \
  --role=roles/secretmanager.secretAccessor

# 2. Uncomment JOBS_TOKEN in backend/deploy/dev.yaml and deploy (tag dev-vX.Y.Z)

# 3. Call it every 15 minutes during the day
gcloud services enable cloudscheduler.googleapis.com --project="$PROJECT"
URL=$(gcloud run services describe unit-backend --project="$PROJECT" --region="$REGION" --format='value(status.url)')
gcloud scheduler jobs create http unit-reminders --project="$PROJECT" --location="$REGION" \
  --schedule='*/15 7-19 * * *' --time-zone=Asia/Jerusalem --attempt-deadline=180s \
  --uri="${URL}/api/notifications/jobs/run" --http-method=POST \
  --headers="X-Jobs-Token=$(gcloud secrets versions access latest --secret=JOBS_TOKEN --project="$PROJECT")"
```

Use the `run.app` address and a job in the same project:
[internal ingress](https://docs.cloud.google.com/run/docs/securing/ingress) accepts Cloud Scheduler
only that way. The job keeps a copy of the token, readable by anyone who can view the job, so after
changing the secret deploy the backend again and update the job's header.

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
