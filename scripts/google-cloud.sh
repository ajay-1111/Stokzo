#!/usr/bin/env bash
# Makes everything Stokzo needs on Google Cloud, in London. Run it in Cloud Shell, signed in with the Stokzo Google account:
#   bash google-cloud.sh
# Safe to run again: whatever already exists is left alone. It never prints a password or key, and never upgrades billing.
set -euo pipefail

REGION=europe-west2
REPO=ajay-1111/Stokzo
REPO_ID=1510641856          # GitHub's own number for the repository, so nobody can reuse the name
SAVED="$HOME/stokzo.env"
trap 'echo "STOPPED at line $LINENO. Nothing is lost: fix the message above, then run this again." >&2' ERR

# Say what is happening.
step() { printf '\n== %s\n' "$*"; }
# Stop, and say why.
stop() { printf '\nSTOPPED: %s\n' "$*" >&2; exit 1; }
# Does something exist already?
has() { "$@" >/dev/null 2>&1; }
# Try for up to two minutes, because Google needs a moment to notice new accounts and services.
again() { for _ in $(seq 11); do if "$@" >/dev/null 2>&1; then return; fi; sleep 10; done; "$@" >/dev/null; }

# Check which Google account this is, and that its billing is still on the Free Trial.
who() {
  ACCOUNT=$(gcloud config get-value account 2>/dev/null)
  [ -n "$ACCOUNT" ] || stop "Nobody is signed in. Open Cloud Shell with your Stokzo Google account."
  echo "Signed in as: $ACCOUNT"
  read -r -p "Is this the Stokzo Google account? (yes/no) " ok </dev/tty; [ "$ok" = yes ] || stop "Switch account in the top corner of the console, then open Cloud Shell again."
  if [ -f "$SAVED" ]; then
    # shellcheck disable=SC1090
    . "$SAVED"; [ "$OWNER" = "$ACCOUNT" ] || stop "This was started with $OWNER. Sign in with that account, or delete $SAVED to start afresh."
  else
    gcloud billing accounts list --filter=open=true --format='table(name.basename():label=ID,displayName:label=NAME)'
    mapfile -t all < <(gcloud billing accounts list --filter=open=true --format='value(name.basename())')
    [ "${#all[@]}" -gt 0 ] || stop "No billing account yet. Start the Free Trial at https://cloud.google.com/free then run this again."
    BILLING=${all[0]}; [ "${#all[@]}" -eq 1 ] || read -r -p "Type the ID to use: " BILLING </dev/tty
    [[ " ${all[*]} " == *" $BILLING "* ]] || stop "That ID is not in the list."
    echo "Google does not let a script see whether billing is a Free Trial. Check: https://console.cloud.google.com/billing/$BILLING"
    read -r -p "Does that page say Free Trial, with credit left? (yes/no) " ok </dev/tty; [ "$ok" = yes ] || stop "On a paid account this would cost real money, so nothing was made."
    PROJECT=stokzo-$(openssl rand -hex 3); OWNER=$ACCOUNT
    printf 'PROJECT=%s\nBILLING=%s\nOWNER=%s\n' "$PROJECT" "$BILLING" "$OWNER" >"$SAVED"
  fi
}

# The project, its billing, and the Google services it uses.
project() {
  step "Project $PROJECT"
  has gcloud projects describe "$PROJECT" || gcloud projects create "$PROJECT" --name Stokzo --quiet
  gcloud billing projects link "$PROJECT" --billing-account "$BILLING" >/dev/null
  export CLOUDSDK_CORE_PROJECT=$PROJECT CLOUDSDK_CORE_DISABLE_PROMPTS=1
  step "Google services (a minute or two)"
  gcloud services enable run.googleapis.com sqladmin.googleapis.com secretmanager.googleapis.com artifactregistry.googleapis.com iam.googleapis.com \
    iamcredentials.googleapis.com sts.googleapis.com cloudresourcemanager.googleapis.com cloudscheduler.googleapis.com logging.googleapis.com \
    monitoring.googleapis.com billingbudgets.googleapis.com
  export CLOUDSDK_BILLING_QUOTA_PROJECT=$PROJECT
  NUMBER=$(gcloud projects describe "$PROJECT" --format='value(projectNumber)')
}

# An email as soon as any real money, after free credit, would be spent. It warns. It cannot stop spending.
budget() {
  step "Budget warning"
  local found; found=$(gcloud billing budgets list --billing-account "$BILLING" --filter='displayName=stokzo' --format='value(name)')
  [ -n "$found" ] || gcloud billing budgets create --billing-account "$BILLING" --display-name stokzo --budget-amount 1 --filter-projects "projects/$PROJECT" \
    --credit-types-treatment include-all-credits --threshold-rule percent=0.01 --threshold-rule percent=0.5 --threshold-rule percent=1.0 >/dev/null
}

# The smallest PostgreSQL with daily backups. Nothing on the internet can connect to it directly.
database() {
  step "Database (about ten minutes the first time)"
  has gcloud sql instances describe stokzo-db || gcloud sql instances create stokzo-db --async --database-version POSTGRES_16 --edition enterprise --tier db-f1-micro \
    --region "$REGION" --availability-type zonal --storage-type SSD --storage-size 10GB --storage-auto-increase --storage-auto-increase-limit 20 \
    --backup --backup-start-time 03:00 --backup-location "$REGION" --retained-backups-count 7 --enable-point-in-time-recovery \
    --deletion-protection --ssl-mode ENCRYPTED_ONLY --connector-enforcement REQUIRED >/dev/null
  local state=''
  for _ in $(seq 120); do state=$(gcloud sql instances describe stokzo-db --format='value(state)'); [ "$state" != RUNNABLE ] || break; sleep 15; done
  [ "$state" = RUNNABLE ] || stop "The database is still $state. Wait a little and run this again."
  DB=$(gcloud sql instances describe stokzo-db --format='value(connectionName)')
  has gcloud sql databases describe stokzo --instance stokzo-db || gcloud sql databases create stokzo --instance stokzo-db >/dev/null
}

# Store the text it is given as a secret kept only in London, unless that secret already has a value.
keep() {
  local value; value=$(cat)
  if has gcloud secrets versions describe latest --secret "$1"; then return; fi
  has gcloud secrets describe "$1" || gcloud secrets create "$1" --replication-policy user-managed --locations "$REGION" >/dev/null
  printf '%s' "$value" | gcloud secrets versions add "$1" --data-file=- >/dev/null
}
# Read a secret back, for building another one from it.
secret() { gcloud secrets versions access latest --secret "$1"; }

# Keys and passwords, made here and never shown.
secrets() {
  step "Keys and passwords"
  local at="@localhost/stokzo?host=/cloudsql/$DB"
  openssl rand -base64 32 | keep stokzo-secret-key
  for name in stokzo-metrics-token stokzo-jobs-token; do openssl rand -hex 32 | keep "$name"; done
  for name in stokzo-app-db-password stokzo-advice-db-password stokzo-advice-key; do openssl rand -hex 24 | keep "$name"; done
  printf 'postgres://stokzo_admin:%s%s' "$(openssl rand -hex 24)" "$at" | keep stokzo-database-admin-url
  printf 'postgres://stokzo_app:%s%s' "$(secret stokzo-app-db-password)" "$at" | keep stokzo-database-url
  printf 'postgres://stokzo_advice:%s%s' "$(secret stokzo-advice-db-password)" "$at" | keep stokzo-advice-database-url
  local password; password=$(secret stokzo-database-admin-url | sed -E 's#^postgres://[^:]+:([^@]+)@.*#\1#')
  local users; users=$(gcloud sql users list --instance stokzo-db --format='value(name)')
  if ! grep -qx stokzo_admin <<<"$users"; then gcloud sql users create stokzo_admin --instance stokzo-db --password "$password" >/dev/null; fi
}

# The full address of one of our service accounts.
robot() { echo "$1@$PROJECT.iam.gserviceaccount.com"; }
# Let a service account do one job across the project.
allow() { again gcloud projects add-iam-policy-binding "$PROJECT" --member "serviceAccount:$(robot "$1")" --role "$2" --condition None; }
# Let a service account read only the secrets named.
share() { local who=$1 name; shift; for name in "$@"; do again gcloud secrets add-iam-policy-binding "$name" --member "serviceAccount:$(robot "$who")" --role roles/secretmanager.secretAccessor; done; }

# Three service accounts, each able to do only its own job, and somewhere to keep the app's images.
accounts() {
  step "Service accounts and image store"
  local name old
  for name in stokzo-run stokzo-migrate stokzo-deploy; do has gcloud iam service-accounts describe "$(robot "$name")" || gcloud iam service-accounts create "$name" --display-name "$name" >/dev/null; done
  allow stokzo-run roles/cloudsql.client
  share stokzo-run stokzo-secret-key stokzo-database-url stokzo-metrics-token stokzo-jobs-token stokzo-advice-key stokzo-advice-database-url
  allow stokzo-migrate roles/cloudsql.client
  share stokzo-migrate stokzo-database-admin-url stokzo-app-db-password stokzo-advice-db-password
  has gcloud artifacts repositories describe stokzo --location "$REGION" || gcloud artifacts repositories create stokzo --repository-format docker --location "$REGION" >/dev/null
  local rules; rules=$(mktemp)
  echo '[{"name":"old","action":{"type":"Delete"},"condition":{"olderThan":"14d"}},{"name":"newest","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":5}}]' >"$rules"
  gcloud artifacts repositories set-cleanup-policies stokzo --location "$REGION" --policy "$rules" --no-dry-run >/dev/null; rm -f "$rules"
  allow stokzo-deploy roles/run.developer
  again gcloud artifacts repositories add-iam-policy-binding stokzo --location "$REGION" --member "serviceAccount:$(robot stokzo-deploy)" --role roles/artifactregistry.writer
  for name in stokzo-run stokzo-migrate; do again gcloud iam service-accounts add-iam-policy-binding "$(robot "$name")" --member "serviceAccount:$(robot stokzo-deploy)" --role roles/iam.serviceAccountUser; done
  old="serviceAccount:$NUMBER-compute@developer.gserviceaccount.com" # Google's own default account does not need to edit everything
  local strong; strong=$(gcloud projects get-iam-policy "$PROJECT" --flatten='bindings[].members' --filter="bindings.role=roles/editor AND bindings.members=$old" --format='value(bindings.members)')
  if [ -n "$strong" ]; then
    gcloud projects remove-iam-policy-binding "$PROJECT" --member "$old" --role roles/editor --condition None >/dev/null
  fi
}

# GitHub proves who it is and gets a pass that lasts minutes. Only our repository, and only its main branch.
github() {
  step "GitHub sign-in, without any key"
  has gcloud iam workload-identity-pools describe github --location global || gcloud iam workload-identity-pools create github --location global --display-name GitHub >/dev/null
  again gcloud iam workload-identity-pools describe github --location global
  has gcloud iam workload-identity-pools providers describe stokzo --location global --workload-identity-pool github ||
    gcloud iam workload-identity-pools providers create-oidc stokzo --location global --workload-identity-pool github --issuer-uri https://token.actions.githubusercontent.com \
      --attribute-mapping 'google.subject=assertion.sub,attribute.repository=assertion.repository' \
      --attribute-condition "assertion.repository == '$REPO' && assertion.repository_id == '$REPO_ID' && assertion.ref == 'refs/heads/main'" >/dev/null
  again gcloud iam service-accounts add-iam-policy-binding "$(robot stokzo-deploy)" --role roles/iam.workloadIdentityUser \
    --member "principalSet://iam.googleapis.com/projects/$NUMBER/locations/global/workloadIdentityPools/github/attribute.repository/$REPO"
}

# The web address, with Google's sample page until GitHub sends the real app, an hourly nudge for emails, and logs kept in London.
service() {
  step "Web address, hourly jobs and logs"
  has gcloud run services describe stokzo --region "$REGION" || gcloud run deploy stokzo --region "$REGION" --image us-docker.pkg.dev/cloudrun/container/hello --service-account "$(robot stokzo-run)" \
    --memory 512Mi --cpu 1 --min-instances 0 --max-instances 2 --timeout 3600 --allow-unauthenticated
  URL=$(gcloud run services describe stokzo --region "$REGION" --format='value(status.url)')
  has gcloud scheduler jobs describe stokzo-tasks --location "$REGION" || gcloud scheduler jobs create http stokzo-tasks --location "$REGION" --schedule '5 6-21 * * *' --time-zone Europe/London \
    --http-method POST --uri "$URL/tasks" --headers "Authorization=Bearer $(secret stokzo-jobs-token)" >/dev/null
  has gcloud logging buckets describe stokzo-logs --location "$REGION" || gcloud logging buckets create stokzo-logs --location "$REGION" --retention-days 30 >/dev/null
  gcloud logging sinks update _Default "logging.googleapis.com/projects/$PROJECT/locations/$REGION/buckets/stokzo-logs" >/dev/null
}

# What the developer needs. None of it is secret.
report() {
  step "DONE. Copy everything below to your developer. None of it is secret."
  cat <<END
GCP_PROJECT_ID=$PROJECT
GCP_REGION=$REGION
GCP_SQL_CONNECTION=$DB
GCP_IDENTITY_PROVIDER=projects/$NUMBER/locations/global/workloadIdentityPools/github/providers/stokzo
APP_URL=$URL
END
}

# Google looks at the app every 5 minutes, and emails the Stokzo account when it is down. This keeps the app awake, which costs money.
watch() {
  step "Alarm"
  read -r -p "This keeps the app awake all day, which uses credit or money. Go on? (yes/no) " ok </dev/tty; [ "$ok" = yes ] || stop "Nothing was changed."
  local host check channel policy
  host=$(gcloud run services describe stokzo --region "$REGION" --format='value(status.url)' | sed 's#^https://##')
  check=$(gcloud monitoring uptime list-configs --filter='displayName=stokzo' --format='value(name)')
  if [ -z "$check" ]; then
    gcloud monitoring uptime create stokzo --resource-type=uptime-url --resource-labels="host=$host,project_id=$PROJECT" --protocol=https --path=/api/status --period=5 --timeout=10 >/dev/null
    check=$(gcloud monitoring uptime list-configs --filter='displayName=stokzo' --format='value(name)')
  fi
  channel=$(gcloud beta monitoring channels list --filter='displayName=stokzo' --format='value(name)')
  [ -n "$channel" ] || channel=$(gcloud beta monitoring channels create --display-name=stokzo --type=email --channel-labels="email_address=$OWNER" --format='value(name)')
  if [ -z "$(gcloud alpha monitoring policies list --filter='displayName="Stokzo is down"' --format='value(name)')" ]; then
    policy=$(mktemp)
    cat >"$policy" <<END
{"displayName":"Stokzo is down","combiner":"OR","notificationChannels":["$channel"],"conditions":[{"displayName":"No good answer","conditionThreshold":{"filter":"metric.type=\\"monitoring.googleapis.com/uptime_check/check_passed\\" AND resource.type=\\"uptime_url\\" AND metric.labels.check_id=\\"${check##*/}\\"","aggregations":[{"alignmentPeriod":"600s","perSeriesAligner":"ALIGN_NEXT_OLDER","crossSeriesReducer":"REDUCE_COUNT_FALSE","groupByFields":["resource.label.host"]}],"comparison":"COMPARISON_GT","thresholdValue":1,"duration":"300s"}}]}
END
    gcloud alpha monitoring policies create --policy-from-file="$policy" >/dev/null; rm -f "$policy"
  fi
  step "DONE. Google watches https://$host/api/status and emails $OWNER."
}

# Everything, in order. It is inside a function so that a half-downloaded file does nothing.
main() { who; if [ "${1:-}" = watch ]; then export CLOUDSDK_CORE_PROJECT=$PROJECT CLOUDSDK_CORE_DISABLE_PROMPTS=1; watch; return; fi; project; budget; database; secrets; accounts; github; service; report; }
main "$@"
