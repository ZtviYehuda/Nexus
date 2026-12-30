# Deploying to Google Cloud

Two Cloud Run services and one Cloud SQL (PostgreSQL 15) instance, in `me-west1`.

```
browser ──► matzevet-frontend (nginx: site, proxies /api) ──► matzevet-backend (Flask) ──► Cloud SQL
```

The browser only talks to the frontend address, so login cookies work without CORS settings.
`cloudbuild.yaml` gives the frontend the backend address through `BACKEND_URL`.

## First deployment

1. Install the gcloud CLI, then:

   ```bash
   gcloud auth login
   gcloud config set project PROJECT_ID
   ```

2. Enable the APIs and give the accounts their permissions. New projects run both Cloud Build and
   Cloud Run as the default compute account:

   ```bash
   gcloud services enable compute.googleapis.com run.googleapis.com cloudbuild.googleapis.com
   PROJECT_ID=$(gcloud config get-value project)
   NUMBER=$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')
   for ROLE in cloudsql.client secretmanager.secretAccessor storage.objectAdmin \
               artifactregistry.writer run.admin iam.serviceAccountUser logging.logWriter; do
     gcloud projects add-iam-policy-binding "$PROJECT_ID" --condition=None \
       --member="serviceAccount:${NUMBER}-compute@developer.gserviceaccount.com" --role="roles/$ROLE"
   done
   ```

3. From the repository root run `scripts/deploy-gcp.sh` (or `scripts/deploy-gcp.ps1`). It creates the
   database, loads `docker/postgres.init.sql` into it, creates the secrets, builds and deploys.

4. Read the password of the first `admin` login, sign in, and change it:

   ```bash
   gcloud secrets versions access latest --secret=matzevet-initial-admin-password
   ```

## Existing database

The script loads the tables only when it creates the instance. For a database that already holds
data, set `DB_AUTO_INIT=true` on the backend: it applies the files in `database/migrations/` that have
not run yet on every start and records them in `core.schema_migrations`. Without it, run them by hand
in order. All of them can be run again safely.

After changing `database/schema/`, run `python database/build_init.py`; a test fails if
`docker/postgres.init.sql` is out of date.

## Checking messages after a deployment

1. Open the site in two browsers with two different users and send a message each way. It should
   arrive within a few seconds, and the sender's tick should change when it is read.
2. If it does not, look at the backend:

   ```bash
   gcloud run services logs read matzevet-backend --region me-west1 --limit 50
   ```

Messages, read state, presence and typing are all stored in the database, so any number of backend
instances can serve the same conversation.

## Known limits

| Area | Limit |
|---|---|
| Feedback screenshots | Stored on the instance's own disk; lost when Cloud Run replaces it |
| Forgot-password codes | Held in one instance's memory, so a code can fail with several instances; needs SMTP settings as well |
| WhatsApp | The image is built but not deployed; it needs a machine that stays on |
| Phone notifications | Need HTTPS (Cloud Run provides it) and the user's permission in the browser |
