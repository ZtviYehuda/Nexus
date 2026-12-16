#!/usr/bin/env bash
# ──────────────────────────────────────────────────────────────────────────────
#  Nexus (UNIT): one-time GCP infrastructure for an environment
# ──────────────────────────────────────────────────────────────────────────────
#  Creates what the CI/CD components (dev-ops/ci-cd/ci-templates) expect to exist:
#  APIs, Artifact Registry, service accounts + IAM, WIF binding, VPC connector,
#  GCS bucket, Cloud SQL over Private Service Connect, Secret Manager secrets and
#  the internal load balancer (/ → unit-frontend, /api/* → unit-backend).
#  The Cloud Run services are created by the first pipeline deploy
#  (backend/deploy/<env>.yaml, frontend/deploy/<env>.yaml).
#
#  Phase one: backend + frontend only. The WhatsApp service is not deployed.
#
#  Every step is idempotent: what exists is left as is, so it can be re-run after
#  a failure. Secret values are generated here and go straight to Secret Manager;
#  they are never printed. The load balancer IP (ilb-ipv4-unit) is reserved by
#  hand and only referred to by name: this script never creates or changes it.
#
#  Usage (Cloud Shell):
#    infra/setup-env.sh dev check          # read-only: prerequisites, prints the PSC IP
#    DRY_RUN=1 infra/setup-env.sh dev all  # print what would change
#    infra/setup-env.sh dev all
#    infra/setup-env.sh dev <step>...      # steps: check apis registry sas wif connector bucket db secrets lb
#
#  Both internal addresses are reserved by hand and only referred to by name:
#    ilb-ipv4-unit      load balancer (unit-in)
#    unit-ipv4-sql-psc  Cloud SQL PSC endpoint (cloud-sql-psc-subnet). Its IP must
#                       also be POSTGRES_HOST in backend/deploy/dev.yaml; `check` prints it.
#
#  Needs: gcloud (logged in), openssl, and compute.subnetworks.use on unit-in,
#  unit-out and cloud-sql-psc-subnet of the host project.
# ──────────────────────────────────────────────────────────────────────────────
set -euo pipefail

# Never wait for an answer (a prompt hidden behind >/dev/null would hang the run).
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

ENV_NAME="${1:-}"
shift || true

# ── Per-environment settings ─────────────────────────────────────────────────
case "$ENV_NAME" in
  dev)
    PROJECT=il-pol-dev-unit
    HOST_PROJECT=il-pol-nonprd-shamur-cyber
    HOST_NETWORK=il-pol-nonprd-shamur-cyber-vpc
    SUBNET_IN=unit-in          # 172.27.0.192/28, load balancer IP
    SUBNET_OUT=unit-out        # 172.27.0.208/28, Serverless VPC connector
    LB_ADDRESS=ilb-ipv4-unit   # reserved by hand
    LB_IP=172.27.0.196
    PSC_SUBNET=cloud-sql-psc-subnet   # 172.27.14.0/28
    PSC_ADDRESS=unit-ipv4-sql-psc     # reserved by hand
    GITLAB_PROJECT_ID=25              # operational-cyber-section/quick-responses-unit/nexus
    ;;
  prod)
    echo "prod is not configured yet (project, load balancer address name and PSC IP are missing)." >&2
    exit 1
    ;;
  *)
    sed -n '2,33p' "$0"
    exit 1
    ;;
esac

# ── Shared settings ──────────────────────────────────────────────────────────
REGION=me-west1
WIF_POOL=principalSet://iam.googleapis.com/projects/556117063189/locations/global/workloadIdentityPools/gitlab-pool

REPO=unit-repo
RUNTIME_SA_NAME=cr-unit-app
DEPLOYER_SA_NAME=gitlab-deployer
DEPLOY_ROLE_ID=unitDeployExtra
CONNECTOR=cr-unit-conn
BUCKET="${PROJECT}-media"

# Cheap size (platform default): Enterprise, 1 vCPU / 3.75 GB, single zone.
# Grow later: gcloud sql instances patch unit-db --tier=db-custom-2-7680 (restart)
DB_INSTANCE=unit-db
DB_VERSION=POSTGRES_16
DB_EDITION=ENTERPRISE
DB_TIER=db-custom-1-3840
DB_AVAILABILITY=ZONAL
DB_DISK_GB=10
DB_LOG_DAYS=7              # Enterprise keeps at most 7 days of PITR logs
DB_NAME=unit_db            # = POSTGRES_DB in backend/deploy/<env>.yaml
DB_USER=unit_app           # = POSTGRES_USER

PSC_ENDPOINT=unit-db-psc   # forwarding rule → the instance's service attachment

BACKEND_SERVICE=unit-backend
FRONTEND_SERVICE=unit-frontend
LB_NAME=lb-unit

# Names = env variable names the backend reads (backend/deploy/<env>.yaml).
SECRETS=(POSTGRES_PASSWORD SECRET_KEY JWT_SECRET_KEY ENCRYPTION_KEY HMAC_KEY BOOTSTRAP_ADMIN_PASSWORD)

RUNTIME_SA="${RUNTIME_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DEPLOYER_SA="${DEPLOYER_SA_NAME}@${PROJECT}.iam.gserviceaccount.com"
DRY_RUN="${DRY_RUN:-0}"

# ── Helpers ──────────────────────────────────────────────────────────────────
log()  { printf '\n\033[1;34m==> %s\033[0m\n' "$*"; }
ok()   { printf '    \033[32m✓\033[0m %s\n' "$*"; }
skip() { printf '    \033[90m• %s (exists)\033[0m\n' "$*"; }
warn() { printf '    \033[33m! %s\033[0m\n' "$*"; }
fail() { printf '\033[31mFAIL: %s\033[0m\n' "$*" >&2; exit 1; }

# run <cmd…>: executes, or only prints it with DRY_RUN=1 (to stderr, so callers
# that silence stdout still show it). Passwords are masked.
run() {
  if [ "$DRY_RUN" = "1" ]; then
    printf '    [dry-run] %s\n' "$*" | sed -E 's/--password=[^ ]+/--password=***/' >&2
  else
    "$@"
  fi
}

exists() { "$@" >/dev/null 2>&1; }

# Sets PSC_IP from the hand-reserved address; fails if it is missing or misplaced.
resolve_psc_ip() {
  local info
  info=$(gcloud compute addresses describe "$PSC_ADDRESS" --region="$REGION" --project="$PROJECT" \
    --format='value(address,subnetwork.basename())' 2>/dev/null || true)
  [ -n "$info" ] || fail "address ${PSC_ADDRESS} not found in ${PROJECT}/${REGION}. It is reserved by hand; this script does not create it."
  PSC_IP=$(printf '%s' "$info" | cut -f1)
  local sub; sub=$(printf '%s' "$info" | cut -f2)
  [ "$sub" = "$PSC_SUBNET" ] || fail "address ${PSC_ADDRESS} (${PSC_IP}) is on subnet '${sub}', expected ${PSC_SUBNET}."
}

# ── Steps ────────────────────────────────────────────────────────────────────

# Read-only: proves the prerequisites before anything is created.
step_check() {
  log "Prerequisites (read-only)"
  local hsub
  for hsub in "$SUBNET_IN" "$SUBNET_OUT" "$PSC_SUBNET"; do
    # list-usable can come back empty from a service project; describe by name.
    local range
    range=$(gcloud compute networks subnets describe "$hsub" --project="$HOST_PROJECT" --region="$REGION" \
      --format='value(ipCidrRange)' 2>/dev/null || true)
    [ -n "$range" ] || fail "cannot read subnet ${HOST_PROJECT}/${hsub} (missing, or no compute.subnetworks permission)."
    ok "subnet ${hsub} = ${range}"
  done

  local have
  have=$(gcloud compute addresses describe "$LB_ADDRESS" --region="$REGION" --project="$PROJECT" \
    --format='value(address)' 2>/dev/null || true)
  [ -n "$have" ] || fail "address ${LB_ADDRESS} not found in ${PROJECT}/${REGION}. It is reserved by hand; this script does not create it."
  [ "$have" = "$LB_IP" ] || fail "address ${LB_ADDRESS} is ${have}, expected ${LB_IP}."
  ok "load balancer address ${LB_ADDRESS} = ${LB_IP}"

  resolve_psc_ip
  ok "PSC address ${PSC_ADDRESS} = ${PSC_IP} on ${PSC_SUBNET}"
  local deploy_yaml; deploy_yaml="$(dirname "$0")/../backend/deploy/${ENV_NAME}.yaml"
  if [ ! -f "$deploy_yaml" ]; then
    warn "backend/deploy/${ENV_NAME}.yaml not found next to this script: POSTGRES_HOST not compared (must be ${PSC_IP})"
  elif grep -q "value: ${PSC_IP}\$" "$deploy_yaml"; then
    ok "backend/deploy/${ENV_NAME}.yaml POSTGRES_HOST = ${PSC_IP}"
  else
    warn "set POSTGRES_HOST to ${PSC_IP} in backend/deploy/${ENV_NAME}.yaml"
  fi
  ok "GitLab project ID: ${GITLAB_PROJECT_ID}"
}

step_apis() {
  log "APIs in ${PROJECT}"
  run gcloud services enable --project="$PROJECT" --quiet \
    run.googleapis.com \
    artifactregistry.googleapis.com \
    vpcaccess.googleapis.com \
    secretmanager.googleapis.com \
    sqladmin.googleapis.com \
    storage.googleapis.com \
    compute.googleapis.com \
    iam.googleapis.com \
    iamcredentials.googleapis.com \
    cloudresourcemanager.googleapis.com
  ok "enabled"

  # A freshly enabled API can answer SERVICE_DISABLED for minutes; a create that
  # fails halfway is worse than waiting. Wait until the next APIs respond.
  [ "$DRY_RUN" = "1" ] && return 0
  local i
  for i in $(seq 1 30); do
    if exists gcloud sql instances list --project="$PROJECT" --limit=1 &&
       exists gcloud secrets list --project="$PROJECT" --limit=1; then
      ok "Cloud SQL Admin and Secret Manager APIs respond"
      return 0
    fi
    sleep 10
  done
  fail "Cloud SQL Admin / Secret Manager APIs still not usable after 5 minutes. Re-run the script."
}

step_registry() {
  log "Artifact Registry ${REPO}"
  if exists gcloud artifacts repositories describe "$REPO" --location="$REGION" --project="$PROJECT"; then
    skip "$REPO"
  else
    run gcloud artifacts repositories create "$REPO" --project="$PROJECT" --location="$REGION" \
      --repository-format=docker --immutable-tags --description="Nexus (UNIT) images" --quiet
    ok "created ${REGION}-docker.pkg.dev/${PROJECT}/${REPO}"
  fi
}

step_sas() {
  log "Service accounts and IAM"

  local sa
  for sa in "$RUNTIME_SA_NAME:Nexus Cloud Run runtime" "$DEPLOYER_SA_NAME:GitLab CI deployer (WIF)"; do
    local name="${sa%%:*}" display="${sa#*:}"
    if exists gcloud iam service-accounts describe "${name}@${PROJECT}.iam.gserviceaccount.com" --project="$PROJECT"; then
      skip "$name"
    else
      run gcloud iam service-accounts create "$name" --project="$PROJECT" --display-name="$display" --quiet
      ok "created $name"
    fi
  done
  # New service accounts take a few seconds before IAM accepts them.
  [ "$DRY_RUN" = "1" ] || sleep 10

  # Runtime: logs and metrics. Secrets and bucket are granted per resource.
  local role
  for role in roles/logging.logWriter roles/monitoring.metricWriter; do
    run gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${RUNTIME_SA}" \
      --role="$role" --condition=None --quiet >/dev/null
    ok "${RUNTIME_SA_NAME}: ${role}"
  done

  # Deployer:
  #   run.developer       gcloud run services replace
  #   vpcaccess.user      the services use the VPC connector
  #   unitDeployExtra     run.services.setIamPolicy, for invoker-iam-disabled
  if exists gcloud iam roles describe "$DEPLOY_ROLE_ID" --project="$PROJECT"; then
    skip "role ${DEPLOY_ROLE_ID}"
  else
    run gcloud iam roles create "$DEPLOY_ROLE_ID" --project="$PROJECT" \
      --title="Nexus CI deploy extras" --permissions=run.services.setIamPolicy --stage=GA --quiet >/dev/null
    ok "created role ${DEPLOY_ROLE_ID}"
  fi
  for role in roles/run.developer roles/vpcaccess.user "projects/${PROJECT}/roles/${DEPLOY_ROLE_ID}"; do
    run gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${DEPLOYER_SA}" \
      --role="$role" --condition=None --quiet >/dev/null
    ok "${DEPLOYER_SA_NAME}: ${role}"
  done

  run gcloud artifacts repositories add-iam-policy-binding "$REPO" --project="$PROJECT" --location="$REGION" \
    --member="serviceAccount:${DEPLOYER_SA}" --role=roles/artifactregistry.writer --quiet >/dev/null
  ok "${DEPLOYER_SA_NAME}: artifactregistry.writer on ${REPO}"

  run gcloud iam service-accounts add-iam-policy-binding "$RUNTIME_SA" --project="$PROJECT" \
    --member="serviceAccount:${DEPLOYER_SA}" --role=roles/iam.serviceAccountUser --quiet >/dev/null
  ok "${DEPLOYER_SA_NAME}: serviceAccountUser on ${RUNTIME_SA_NAME}"
}

# Deploys run only from protected tags (dev-vX.Y.Z / prod-vX.Y.Z), so bind to
# protected tags, not to any protected ref (that would let main deploy too).
step_wif() {
  log "Workload Identity Federation → ${DEPLOYER_SA_NAME}"
  case "$GITLAB_PROJECT_ID" in *[!0-9]*) fail "GITLAB_PROJECT_ID must be numeric." ;; esac
  run gcloud iam service-accounts add-iam-policy-binding "$DEPLOYER_SA" --project="$PROJECT" \
    --role=roles/iam.workloadIdentityUser \
    --member="${WIF_POOL}/attribute.project_ref_type/${GITLAB_PROJECT_ID}/tag/true" --quiet >/dev/null
  ok "project_ref_type/${GITLAB_PROJECT_ID}/tag/true → ${DEPLOYER_SA_NAME}"
}

step_connector() {
  log "Serverless VPC connector ${CONNECTOR}"
  if exists gcloud compute networks vpc-access connectors describe "$CONNECTOR" --region="$REGION" --project="$PROJECT"; then
    skip "$CONNECTOR"
  else
    run gcloud compute networks vpc-access connectors create "$CONNECTOR" --project="$PROJECT" --region="$REGION" \
      --subnet="$SUBNET_OUT" --subnet-project="$HOST_PROJECT" \
      --machine-type=e2-micro --min-instances=2 --max-instances=10 --quiet
    ok "created on ${HOST_PROJECT}/${SUBNET_OUT}"
  fi
}

# Uploads (feedback screenshots, reports). Cloud Run's local disk is lost.
step_bucket() {
  log "GCS bucket gs://${BUCKET}"
  if exists gcloud storage buckets describe "gs://${BUCKET}" --project="$PROJECT"; then
    skip "gs://${BUCKET}"
  else
    run gcloud storage buckets create "gs://${BUCKET}" --project="$PROJECT" --location="$REGION" \
      --uniform-bucket-level-access --public-access-prevention --quiet
    ok "created gs://${BUCKET}"
  fi
  run gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" \
    --member="serviceAccount:${RUNTIME_SA}" --role=roles/storage.objectAdmin --quiet >/dev/null
  ok "${RUNTIME_SA_NAME}: storage.objectAdmin on gs://${BUCKET}"
}

step_db() {
  resolve_psc_ip
  log "Cloud SQL ${DB_INSTANCE} (${DB_VERSION}, ${DB_EDITION}, ${DB_TIER}, ${DB_AVAILABILITY}, PSC)"
  if exists gcloud sql instances describe "$DB_INSTANCE" --project="$PROJECT"; then
    skip "$DB_INSTANCE"
  else
    # No public IP, TLS required, Private Service Connect accepted only from this project.
    run gcloud sql instances create "$DB_INSTANCE" --project="$PROJECT" --region="$REGION" \
      --database-version="$DB_VERSION" --edition="$DB_EDITION" --tier="$DB_TIER" \
      --availability-type="$DB_AVAILABILITY" \
      --enable-private-service-connect --allowed-psc-projects="$PROJECT" --no-assign-ip \
      --storage-type=SSD --storage-size="$DB_DISK_GB" --storage-auto-increase \
      --backup --backup-start-time=00:00 --retained-backups-count=7 \
      --enable-point-in-time-recovery --retained-transaction-log-days="$DB_LOG_DAYS" \
      --maintenance-window-day=SUN --maintenance-window-hour=0 \
      --ssl-mode=ENCRYPTED_ONLY --server-ca-mode=GOOGLE_MANAGED_INTERNAL_CA \
      --deletion-protection --quiet
    ok "created ${DB_INSTANCE}"
  fi

  if exists gcloud sql databases describe "$DB_NAME" --instance="$DB_INSTANCE" --project="$PROJECT"; then
    skip "database ${DB_NAME}"
  else
    run gcloud sql databases create "$DB_NAME" --instance="$DB_INSTANCE" --project="$PROJECT" --quiet
    ok "created database ${DB_NAME}"
  fi

  db_psc_endpoint
  # The application user and its password are created with the POSTGRES_PASSWORD
  # secret (step_secrets), so the password lives in one place only.
}

# Forwarding rule in this project, on the hand-reserved address, to the instance's
# service attachment. Accepted automatically (allowed consumer project).
db_psc_endpoint() {
  # The address is reserved by hand (resolve_psc_ip checked it); only the forwarding rule is ours.
  if exists gcloud compute forwarding-rules describe "$PSC_ENDPOINT" --region="$REGION" --project="$PROJECT"; then
    skip "PSC endpoint ${PSC_ENDPOINT}"
  else
    local attachment
    attachment=$(gcloud sql instances describe "$DB_INSTANCE" --project="$PROJECT" --format='value(pscServiceAttachmentLink)' 2>/dev/null || true)
    if [ -z "$attachment" ] && [ "$DRY_RUN" != "1" ]; then
      fail "${DB_INSTANCE} has no service attachment (is PSC enabled on it?)."
    fi
    run gcloud compute forwarding-rules create "$PSC_ENDPOINT" --project="$PROJECT" --region="$REGION" \
      --network="projects/${HOST_PROJECT}/global/networks/${HOST_NETWORK}" --address="$PSC_ADDRESS" \
      --target-service-attachment="${attachment:-<service attachment of ${DB_INSTANCE}>}" --quiet
    ok "PSC endpoint ${PSC_ENDPOINT} → ${DB_INSTANCE}"
  fi

  [ "$DRY_RUN" = "1" ] && return 0
  local status="" i
  for i in $(seq 1 30); do
    status=$(gcloud compute forwarding-rules describe "$PSC_ENDPOINT" --region="$REGION" --project="$PROJECT" --format='value(pscConnectionStatus)')
    [ "$status" = "ACCEPTED" ] && break
    sleep 10
  done
  [ "$status" = "ACCEPTED" ] || fail "PSC connection of ${PSC_ENDPOINT} is '${status}', not ACCEPTED. Check: gcloud sql instances patch ${DB_INSTANCE} --project=${PROJECT} --allowed-psc-projects=${PROJECT}"
  ok "PSC connection ACCEPTED (${PSC_IP} → ${DB_INSTANCE})"
}

# create_secret <name> : value from stdin; no-op if the secret already has a version.
create_secret() {
  local name="$1"
  if secret_has_version "$name"; then
    cat >/dev/null
    skip "secret ${name}"
    return 0
  fi
  if [ "$DRY_RUN" = "1" ]; then
    cat >/dev/null
    printf '    [dry-run] create secret %s with a generated value\n' "$name" >&2
    return 0
  fi
  exists gcloud secrets describe "$name" --project="$PROJECT" ||
    gcloud secrets create "$name" --project="$PROJECT" \
      --replication-policy=user-managed --locations="$REGION" --quiet >/dev/null
  gcloud secrets versions add "$name" --project="$PROJECT" --data-file=- --quiet >/dev/null
  ok "secret ${name}"
}

secret_has_version() {
  exists gcloud secrets describe "$1" --project="$PROJECT" &&
    [ -n "$(gcloud secrets versions list "$1" --project="$PROJECT" --filter=state=ENABLED --limit=1 --format='value(name)')" ]
}

step_secrets() {
  log "Secret Manager"

  # POSTGRES_PASSWORD: the app user is created/reset here with a fresh password
  # that goes straight into the secret. Hex only, although the backend now
  # percent-encodes the password in the connection URL anyway.
  if secret_has_version POSTGRES_PASSWORD; then
    skip "secret POSTGRES_PASSWORD"
  else
    local pass
    pass=$(openssl rand -hex 24)
    if exists gcloud sql users describe "$DB_USER" --instance="$DB_INSTANCE" --project="$PROJECT"; then
      run gcloud sql users set-password "$DB_USER" --instance="$DB_INSTANCE" --project="$PROJECT" \
        --password="$pass" --quiet >/dev/null
    else
      run gcloud sql users create "$DB_USER" --instance="$DB_INSTANCE" --project="$PROJECT" \
        --password="$pass" --quiet >/dev/null
    fi
    printf '%s' "$pass" | create_secret POSTGRES_PASSWORD
    unset pass
  fi

  # Flask session key and JWT signing key.
  openssl rand -hex 32 | tr -d '\n' | create_secret SECRET_KEY
  openssl rand -hex 32 | tr -d '\n' | create_secret JWT_SECRET_KEY
  # Personal-data encryption key and blind-index key. NEVER regenerate once data
  # exists: rows encrypted with the old key become unreadable.
  openssl rand -hex 32 | tr -d '\n' | create_secret ENCRYPTION_KEY
  openssl rand -hex 32 | tr -d '\n' | create_secret HMAC_KEY
  # First admin on an empty database (the backend reads it as INITIAL_ADMIN_PASSWORD,
  # changed at first login). Read it once with:
  #   gcloud secrets versions access latest --secret=BOOTSTRAP_ADMIN_PASSWORD --project=${PROJECT}
  openssl rand -base64 24 | tr -d '\n' | create_secret BOOTSTRAP_ADMIN_PASSWORD

  log "Secret access for ${RUNTIME_SA_NAME}"
  local s
  for s in "${SECRETS[@]}"; do
    run gcloud secrets add-iam-policy-binding "$s" --project="$PROJECT" \
      --member="serviceAccount:${RUNTIME_SA}" --role=roles/secretmanager.secretAccessor --quiet >/dev/null
    ok "secretAccessor on ${s}"
  done
}

step_lb() {
  log "Internal Application Load Balancer ${LB_NAME} (/ → frontend, /api/* → backend)"
  local subnet="projects/${HOST_PROJECT}/regions/${REGION}/subnetworks/${SUBNET_IN}"
  local network="projects/${HOST_PROJECT}/global/networks/${HOST_NETWORK}"

  # The address is reserved by hand. Refer to it by name; never create it.
  if ! exists gcloud compute addresses describe "$LB_ADDRESS" --region="$REGION" --project="$PROJECT"; then
    fail "address ${LB_ADDRESS} not found in ${PROJECT}. Reserve it (${LB_IP} on ${SUBNET_IN}) first; this script does not create it."
  fi

  # Serverless NEGs may point at services that don't exist yet: the first
  # pipeline deploy creates them. No health check / timeout on serverless backends.
  local pair neg svc bes
  for pair in "unit-backend-neg:${BACKEND_SERVICE}:unit-backend-bes" "unit-frontend-neg:${FRONTEND_SERVICE}:unit-frontend-bes"; do
    IFS=: read -r neg svc bes <<<"$pair"
    if exists gcloud compute network-endpoint-groups describe "$neg" --region="$REGION" --project="$PROJECT"; then
      skip "NEG ${neg}"
    else
      run gcloud compute network-endpoint-groups create "$neg" --project="$PROJECT" --region="$REGION" \
        --network-endpoint-type=serverless --cloud-run-service="$svc" --quiet
      ok "NEG ${neg} → ${svc}"
    fi
    if exists gcloud compute backend-services describe "$bes" --region="$REGION" --project="$PROJECT"; then
      skip "backend service ${bes}"
    else
      run gcloud compute backend-services create "$bes" --project="$PROJECT" --region="$REGION" \
        --load-balancing-scheme=INTERNAL_MANAGED --protocol=HTTPS --quiet
      run gcloud compute backend-services add-backend "$bes" --project="$PROJECT" --region="$REGION" \
        --network-endpoint-group="$neg" --network-endpoint-group-region="$REGION" --quiet
      ok "backend service ${bes}"
    fi
  done

  if exists gcloud compute url-maps describe "$LB_NAME" --region="$REGION" --project="$PROJECT"; then
    skip "URL map ${LB_NAME}"
  else
    run gcloud compute url-maps create "$LB_NAME" --project="$PROJECT" --region="$REGION" \
      --default-service=unit-frontend-bes --quiet
    run gcloud compute url-maps add-path-matcher "$LB_NAME" --project="$PROJECT" --region="$REGION" \
      --path-matcher-name=unit-paths --default-service=unit-frontend-bes \
      --backend-service-path-rules="/api/*=unit-backend-bes" --new-hosts='*' --quiet
    ok "URL map ${LB_NAME}"
  fi

  if exists gcloud compute target-http-proxies describe "${LB_NAME}-target-proxy" --region="$REGION" --project="$PROJECT"; then
    skip "target proxy ${LB_NAME}-target-proxy"
  else
    run gcloud compute target-http-proxies create "${LB_NAME}-target-proxy" --project="$PROJECT" --region="$REGION" \
      --url-map="$LB_NAME" --url-map-region="$REGION" --quiet
    ok "target proxy ${LB_NAME}-target-proxy"
  fi

  if exists gcloud compute forwarding-rules describe "${LB_NAME}-forwarding-rule" --region="$REGION" --project="$PROJECT"; then
    skip "forwarding rule ${LB_NAME}-forwarding-rule"
  else
    run gcloud compute forwarding-rules create "${LB_NAME}-forwarding-rule" --project="$PROJECT" --region="$REGION" \
      --load-balancing-scheme=INTERNAL_MANAGED --network="$network" --subnet="$subnet" \
      --address="$LB_ADDRESS" --ports=80 \
      --target-http-proxy="${LB_NAME}-target-proxy" --target-http-proxy-region="$REGION" --quiet
    ok "forwarding rule ${LB_NAME}-forwarding-rule on ${LB_ADDRESS}"
  fi

  if [ "$DRY_RUN" != "1" ]; then
    echo "    LB address: http://$(gcloud compute forwarding-rules describe "${LB_NAME}-forwarding-rule" --region="$REGION" --project="$PROJECT" --format='value(IPAddress)')"
  fi
}

# ── Main ─────────────────────────────────────────────────────────────────────
[ "$#" -gt 0 ] || { sed -n '2,33p' "$0"; exit 1; }
STEPS=()
for arg in "$@"; do
  if [ "$arg" = "all" ]; then
    STEPS+=(check apis registry sas wif connector bucket db secrets lb)
  else
    STEPS+=("$arg")
  fi
done

echo "Environment: ${ENV_NAME}  project: ${PROJECT}  host: ${HOST_PROJECT}$([ "$DRY_RUN" = "1" ] && echo '  (DRY RUN)')"
gcloud projects describe "$PROJECT" --format='value(projectId)' >/dev/null

for step in "${STEPS[@]}"; do
  case "$step" in
    check|apis|registry|sas|wif|connector|bucket|db|secrets|lb) "step_${step}" ;;
    *) fail "Unknown step: ${step}" ;;
  esac
done

log "Done (${ENV_NAME})"
