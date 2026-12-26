# Putting Stokzo on Google Cloud

Everything runs in London (`europe-west2`): Cloud Run for the app with its advice service beside it, Cloud SQL for PostgreSQL, and Secret Manager for keys.

## What it costs

- **During Google's Free Trial** ($300 credit, 90 days) you are not billed unless you press **Upgrade**.
- **Afterwards it is not free.** The database runs all day, and the app runs while a till is open. Check the pricing calculator before upgrading.
- **A budget warns you. It does not stop spending** on a database that is already running.

## 1. Set it up

Start Google's Free Trial with the Google account that will own Stokzo, and do not press **Upgrade**. Open Cloud Shell with that account, then:

```sh
curl -fsSLO https://raw.githubusercontent.com/ajay-1111/Stokzo/main/scripts/google-cloud.sh && bash google-cloud.sh
```

Once the repository is private, upload [scripts/google-cloud.sh](../scripts/google-cloud.sh) to Cloud Shell instead. It asks which account and which billing to use before it makes anything, and it is safe to run again. The five lines it prints at the end are not secret.

## 2. Tell GitHub where to deploy

In the repository: **Settings > Secrets and variables > Actions > Variables**. These are not secrets.

Add the five names and values the script printed: `GCP_PROJECT_ID`, `GCP_REGION`, `GCP_SQL_CONNECTION`, `GCP_IDENTITY_PROVIDER` and `APP_URL`. Add `MAIL_FROM`, such as `Stokzo <hello@your-domain>`, when email is ready.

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

**For the support desk,** run the same lines again with the name `stokzo-first-lead` and this in place of the arguments: `--args "scripts/support.js,--name,Your Name,--email,you@example.com"`. Open that link, choose a different password, and turn on two-step sign-in. The desk is at your address with `/#desk` at the end.

## 4. Morning emails

The app sleeps when nobody uses it. The script made a scheduled job that wakes it every hour from 6am to 9pm to send emails and tidy up. Waking it more often uses the free credit faster.

## 5. Email

Get an SMTP address from an email company, then store it and switch it on:

```sh
printf 'smtps://user:password@smtp.example.com' | gcloud secrets create stokzo-smtp-url --project $PROJECT --replication-policy user-managed --locations $REGION --data-file -
gcloud secrets add-iam-policy-binding stokzo-smtp-url --project $PROJECT --member serviceAccount:stokzo-run@$PROJECT.iam.gserviceaccount.com --role roles/secretmanager.secretAccessor
```

Add the GitHub variable `GCP_EMAIL_ON` with the value `true`, and run the deployment again.

## 6. The alarm

When you open for real, run this in Cloud Shell:

```sh
bash google-cloud.sh watch
```

Google then looks at `/api/status` every 5 minutes and emails the Stokzo Google account if it fails twice. It has a cost: the looking keeps the app awake all day, so it stops sleeping for free. Fridge alarms and phone alerts need it awake too. Check the price on Google's calculator before you switch it on.

## 7. Taking payment from shops

Store the two Stripe keys the same way as the email address, as `stokzo-stripe-key` and `stokzo-stripe-hook`, and let `stokzo-run` read them. Then add the GitHub variable `GCP_BILLING_ON` with the value `true`. See [Connecting other systems](integrations.md) for the Stripe side.

## 8. Before real shops use it

- Make the repository private and protect `main` (see [CONTRIBUTING.md](../CONTRIBUTING.md)).
- Save a copy of `stokzo-secret-key` somewhere safe outside Google Cloud. Without it, backups cannot be read.
- Restore a Cloud SQL backup into a new instance once, to prove it works.
- For more than a few shops, move to a dedicated-core database with high availability, and raise `--max-instances` and the pool size together.

## Going back

Open **Cloud Run > stokzo > Revisions** and send all traffic to the one before. Table changes only add, so the older version still works.
