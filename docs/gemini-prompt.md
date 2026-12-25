# The prompt for Google Cloud

Sign up for Google's Free Trial first and do not press **Upgrade**. Open Gemini Cloud Assist in the Google Cloud console and paste this. If it answers with a script, read it, then run it in Cloud Shell. What to do next is in [google-cloud.md](google-cloud.md).

```text
You are setting up Google Cloud for a production web app called Stokzo (a Node.js container, a small Python container beside it, and PostgreSQL). It holds UK staff data, so everything must stay in London (europe-west2).

Write ONE bash script for Cloud Shell that I can safely run twice (skip anything that already exists). Stop at the first error. Show me the plan and wait for my approval before changing anything. Never print a password, key or secret value. Never create a service account key file. Do not upgrade my billing account.

VARIABLES AT THE TOP
PROJECT_ID="stokzo-" plus 6 random characters, saved to ~/stokzo.env and reused on the next run. REGION=europe-west2. GITHUB_REPO=ajay-1111/Stokzo. BILLING_ACCOUNT: list my accounts and let me choose. ALERT_EMAIL: ask me.

1. PROJECT: create it, link the billing account, and tell me whether that account is a Free Trial or a paid account. If it is paid, stop and ask me before continuing.

2. ENABLE APIS: run, sqladmin, secretmanager, artifactregistry, iam, iamcredentials, sts, cloudresourcemanager, cloudscheduler, logging, monitoring, billingbudgets.

3. BUDGET: 1 unit of the billing account's own currency per month for this project, counting credits, with email alerts at 1%, 50% and 100%. Remind me that this warns but does not stop spending.

4. DATABASE: Cloud SQL instance "stokzo-db": PostgreSQL 16, Enterprise edition, smallest shared-core tier (db-f1-micro), zonal, 10 GB SSD, storage auto-increase with a limit of 20 GB. Do NOT use the 30-day Cloud SQL free trial instance, because it has no backups. Turn on daily backups (keep 7), point-in-time recovery, deletion protection, encrypted connections only, and connector enforcement REQUIRED. No authorised networks. Create database "stokzo" and user "stokzo_admin" with a random password (openssl rand -hex 24).

5. SECRETS in Secret Manager, replicated only in europe-west2. Pipe values straight in, never echo them, and never replace a secret that already exists:
- stokzo-secret-key: openssl rand -base64 32
- stokzo-app-db-password and stokzo-advice-db-password: openssl rand -hex 24 each
- stokzo-advice-key: openssl rand -hex 24
- stokzo-metrics-token and stokzo-jobs-token: openssl rand -hex 32 each
- stokzo-database-admin-url: postgres://stokzo_admin:PASSWORD@localhost/stokzo?host=/cloudsql/CONNECTION_NAME
- stokzo-database-url: postgres://stokzo_app:APP_DB_PASSWORD@localhost/stokzo?host=/cloudsql/CONNECTION_NAME
- stokzo-advice-database-url: postgres://stokzo_advice:ADVICE_DB_PASSWORD@localhost/stokzo?host=/cloudsql/CONNECTION_NAME
Do NOT create the stokzo_app or stokzo_advice database users. The app's own migration creates them with limited rights.

6. SERVICE ACCOUNTS, with no other roles than these:
- stokzo-run (the app): roles/cloudsql.client on the project; secretAccessor ONLY on stokzo-secret-key, stokzo-database-url, stokzo-metrics-token, stokzo-jobs-token, stokzo-advice-key, stokzo-advice-database-url.
- stokzo-migrate (updates tables): roles/cloudsql.client on the project; secretAccessor ONLY on stokzo-database-admin-url, stokzo-app-db-password and stokzo-advice-db-password.
- stokzo-deploy (GitHub): roles/run.developer on the project; roles/artifactregistry.writer ONLY on the "stokzo" repository; roles/iam.serviceAccountUser ONLY on stokzo-run and stokzo-migrate.
Give nobody Owner or Editor except me. Remove Editor from the default compute service account if it has it.

7. CONTAINER IMAGES: Artifact Registry Docker repository "stokzo" in europe-west2, with a cleanup policy that keeps the 5 newest versions and deletes others after 14 days.

8. GITHUB SIGN-IN WITHOUT KEYS: Workload Identity pool "github", OIDC provider "stokzo", issuer https://token.actions.githubusercontent.com. Map google.subject=assertion.sub, attribute.repository=assertion.repository, attribute.ref=assertion.ref. Condition: assertion.repository == 'ajay-1111/Stokzo' && assertion.ref == 'refs/heads/main'. Let only principalSet .../attribute.repository/ajay-1111/Stokzo use stokzo-deploy (roles/iam.workloadIdentityUser).

9. CLOUD RUN: service "stokzo" in europe-west2 with the placeholder image us-docker.pkg.dev/cloudrun/container/hello, service account stokzo-run, the Cloud SQL instance attached, 512Mi memory, 1 CPU, minimum 0 and maximum 2 instances, request timeout 3600 seconds, public access allowed. GitHub will replace the image later.

10. LOGS: a log bucket "stokzo-logs" in europe-west2 keeping 30 days, and point the project's _Default sink at it.

11. UPTIME CHECK: an uptime check on the Cloud Run address with an email alert to ALERT_EMAIL.

AT THE END, print only these (none are secret) so I can copy them to my developer:
PROJECT_ID, PROJECT_NUMBER, REGION, SQL_CONNECTION_NAME, ARTIFACT_REPOSITORY (full path), WORKLOAD_IDENTITY_PROVIDER (full name starting projects/), the three service account emails, CLOUD_RUN_URL, whether billing is Free Trial or paid, and the output of: gcloud secrets list --format="value(name)"
```
