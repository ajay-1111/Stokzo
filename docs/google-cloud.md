# Putting Stokzo on Google Cloud

Everything runs in London (`europe-west2`): Cloud Run for the app with its advice service beside it, Cloud SQL for PostgreSQL, and Secret Manager for keys.

## What it costs

- **During Google's Free Trial** ($300 credit, 90 days) you are not billed unless you press **Upgrade**.
- **Afterwards it is not free.** The database runs all day, and the app runs while a till is open. Check the pricing calculator before upgrading.
- **A budget warns you. It does not stop spending** on a database that is already running.

## 1. Set it up

Paste [the prompt](gemini-prompt.md) into Gemini Cloud Assist, or into any assistant that writes a script you can run in Cloud Shell. Read the script before you run it. Keep the short list it prints at the end. None of it is secret.

## 2. Tell GitHub where to deploy

In the repository: **Settings > Secrets and variables > Actions > Variables**. These are not secrets.

| Name | Value |
| --- | --- |
| `GCP_PROJECT_ID` | PROJECT_ID |
| `GCP_REGION` | `europe-west2` |
| `GCP_SQL_CONNECTION` | SQL_CONNECTION_NAME |
| `GCP_IDENTITY_PROVIDER` | WORKLOAD_IDENTITY_PROVIDER |
| `APP_URL` | CLOUD_RUN_URL, with no slash at the end |
| `MAIL_FROM` | `Stokzo <hello@your-domain>` |

Then merge into `main`, or press **Actions > deploy > Run workflow**. It tests, builds both images, updates the tables and switches over to what [deploy/service.yaml](../deploy/service.yaml) describes. Until `GCP_PROJECT_ID` exists, it does nothing.

## 3. Make the first shop

In Cloud Shell, after the first deployment:

```sh
PROJECT=your-project-id; REGION=europe-west2; DB=your-sql-connection-name; URL=your-cloud-run-url
IMAGE=$(gcloud run services describe stokzo --project $PROJECT --region $REGION --format 'value(spec.template.spec.containers[0].image)')
gcloud run jobs deploy stokzo-first-shop --project $PROJECT --region $REGION --image "$IMAGE" --command node \
  --args "scripts/setup.js,--shop,Your Shop,--name,Your Name,--email,you@example.com,--link" \
  --service-account stokzo-run@$PROJECT.iam.gserviceaccount.com --set-cloudsql-instances "$DB" --set-env-vars APP_URL=$URL \
  --set-secrets SECRET_KEY=stokzo-secret-key:latest,DATABASE_URL=stokzo-database-url:latest
gcloud run jobs execute stokzo-first-shop --project $PROJECT --region $REGION --wait
gcloud logging read 'resource.labels.job_name="stokzo-first-shop"' --project $PROJECT --limit 10 --format 'value(textPayload)'
gcloud run jobs delete stokzo-first-shop --project $PROJECT --region $REGION --quiet
```

Open the link within 24 hours to choose your password. It works once.

## 4. Wake it for morning emails

The app sleeps when nobody uses it. This wakes it every 15 minutes to send emails and tidy up:

```sh
gcloud scheduler jobs create http stokzo-tasks --project $PROJECT --location $REGION --schedule "*/15 * * * *" --http-method POST \
  --uri "$URL/tasks" --headers "Authorization=Bearer $(gcloud secrets versions access latest --secret stokzo-jobs-token --project $PROJECT)"
```

## 5. Email

Get an SMTP address from an email company, then store it and switch it on:

```sh
printf 'smtps://user:password@smtp.example.com' | gcloud secrets create stokzo-smtp-url --project $PROJECT --replication-policy user-managed --locations $REGION --data-file -
gcloud secrets add-iam-policy-binding stokzo-smtp-url --project $PROJECT --member serviceAccount:stokzo-run@$PROJECT.iam.gserviceaccount.com --role roles/secretmanager.secretAccessor
```

Add the GitHub variable `GCP_EMAIL_ON` with the value `true`, and run the deployment again.

## 6. Before real shops use it

- Make the repository private and protect `main` (see [CONTRIBUTING.md](../CONTRIBUTING.md)).
- Save a copy of `stokzo-secret-key` somewhere safe outside Google Cloud. Without it, backups cannot be read.
- Restore a Cloud SQL backup into a new instance once, to prove it works.
- For more than a few shops, move to a dedicated-core database with high availability, and raise `--max-instances` and the pool size together.

## Going back

Open **Cloud Run > stokzo > Revisions** and send all traffic to the one before. Table changes only add, so the older version still works.
