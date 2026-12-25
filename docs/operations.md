# Running Stokzo

## What it needs

- One server, or several, with Node 22 or Docker.
- PostgreSQL 16, with two sign-ins: an administrator for migrations and backups, and `stokzo_app` for the app. The app refuses to start with the administrator.
- HTTPS in front of it. Set `APP_URL` to the `https://` address. If a proxy is in front, also set `STOKZO__server__trustProxy=true`, or every visitor looks like the same person to the limits.
- An SMTP address for email.

`.env.example` lists every value.

## Every day

`npm run backup` makes one encrypted file, reads it back to check it, and deletes files older than 14 days. Run it from a daily schedule and copy the result to another place. If your host makes backups, set `STOKZO__backup__madeByHost=true`.

**Keep `SECRET_KEY` somewhere apart from the backups.** Without it, a backup cannot be opened.

## Practise a restore every few months

```sh
createdb stokzo_restore
DATABASE_ADMIN_URL=postgres://.../stokzo_restore npm run restore -- backups/stokzo-....dump.enc
```

It only writes into an empty database. Start the app against it, sign in as the owner, and press **Records > Check all records**.

## Change the master key

1. Make one with `npm run key`.
2. Put it in `SECRET_KEY`, move the old one to `SECRET_KEY_OLD`, and restart the app.
3. Run `npm run rotate`.
4. Keep `SECRET_KEY_OLD`. It still proves older records and opens passwords until each person next signs in.

## When something is wrong

| What you see | What to do |
| --- | --- |
| Somebody quotes a reference number | Search the log for it. The full reason is on that line |
| "Very busy" | Look at `stokzo_db_connections` on `/metrics`. Raise `database.poolSize` or `WORKERS`, within what PostgreSQL allows |
| Emails are not arriving | Search the log for `send_failed`. Waiting emails are sent again by themselves |
| Receipts do not print | **Set up** shows when the print helper was last seen |
| An owner is locked out | `npm run reset -- --email you@example.com` on the server |
| A lost phone or tablet | **Set up > Sign everyone else out**, then record it under **Privacy** |
| Records do not check out | Stop changing things. Keep a copy of the database, find the last good seal in the daily emails, and restore beside the live one to compare |

## Watching it

`/healthz` says the program is running. `/readyz` also checks the database. `/metrics` is for Prometheus and needs `METRICS_TOKEN`. Good alerts to set: `/readyz` failing for a minute, any `"level":"error"` in the logs, and no backup in 36 hours.

## Several servers

They can share one database with nothing else to set up. Live updates, limits, emails and morning jobs already work across all of them. On hosts that put an idle server to sleep, set `JOBS_TOKEN` and call `POST /tasks` every few minutes.
