# Running Stokzo

## What it needs

- One server, or several, with Node 22 and Python 3.11 or later, or Docker.
- PostgreSQL 16, with three sign-ins: an administrator for migrations and backups, `stokzo_app` for the app, and `stokzo_advice`, which can only read, for advice. Neither service starts with a sign-in that is too strong.
- HTTPS in front of it. Set `APP_URL` to the `https://` address. If a proxy is in front, also set `STOKZO__server__trustProxy=true`, or every visitor looks like the same person to the limits.
- An SMTP address for email.

`.env.example` lists every value.

## Every day

`npm run backup` makes one encrypted file, reads it back to check it, and deletes files older than 14 days. Run it from a daily schedule and copy the result to another place. If your host makes backups, set `STOKZO__backup__madeByHost=true`.

**Keep `SECRET_KEY` somewhere apart from the backups.** Without it, a backup cannot be opened.

## The support desk

The people who run Stokzo sign in at `/#desk`, apart from any shop.

1. **Add the first lead** on the server: `npm run support -- --name "Your Name" --email you@example.com`. It prints a link that works once.
2. **Turn on two-step sign-in** when it asks. Nothing works before that.
3. **Add everybody else** under **The desk**. Agents answer tickets and help shops. Leads can also change accounts, pause a business, message every shop and add people.

Emails about tickets need `SMTP_URL` and `MAIL_FROM`. How soon each kind of ticket should be answered, the support hours shown to customers, and how long a look inside a shop lasts are under `support` in the configuration. If a lead loses their phone, run the same command again for their address.

## Before you open

A lead opens **The desk > Ready to open?** It ticks what the server can see, such as emails and backups, and lets a person tick the rest. [The checklist](legal/launch-checklist.md) explains each step.

The company's details, and the solicitor's approval of the legal pages, go under `company` and `legal` in the configuration. When the words change, raise `legal.version` and every owner is asked again.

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
| Somebody quotes a reference number | It is on their ticket too. Search the log for it. The full reason is on that line |
| "Very busy" | Look at `stokzo_db_connections` on `/metrics`. Raise `database.poolSize` or `WORKERS`, within what PostgreSQL allows |
| Emails are not arriving | Search the log for `send_failed`. Waiting emails are sent again by themselves |
| "Advice is not available right now" | The till and stock are not affected. Search the log for `advice_unavailable`, check the advice service answers on `/readyz`, and that both have the same `ADVICE_KEY` |
| Receipts do not print | **Set up** shows when the print helper was last seen |
| Orders from a delivery app do not arrive | Search the log for `/api/hooks/`. "Not signed correctly" means the secret in **Set up** is wrong. An item marked "Not matched" needs its barcode in the app's own menu |
| A day is not in Xero or QuickBooks | **Money > Accountant** says which code is missing, or asks the owner to sign in again. Days that waited are then sent |
| An invoice photo cannot be read | Lay it flat in good light, one page at a time. The text can also be pasted |
| A law in the list has changed | Edit `config/laws.json`, with its source and today's date, and restart |
| An owner is locked out | `npm run reset -- --email you@example.com` on the server |
| A lost phone or tablet | **Set up > Sign everyone else out**, then record it under **Privacy** |
| Records do not check out | Stop changing things. Keep a copy of the database, find the last good seal in the daily emails, and restore beside the live one to compare |

## Watching it

**The alarm:** something outside must watch, because a server that is down cannot say so. On any other computer that stays on:

```sh
SMTP_URL=... MAIL_FROM=... WATCH_EMAIL=you@example.com npm run watch -- --url https://your-address
```

It looks every minute, and tells you once after three bad answers and once when it is back. `WATCH_WEBHOOK` also tells another system. On Google Cloud, `bash google-cloud.sh watch` sets up Google's own check instead. Anybody can see how things are at `/#status`.


`/healthz` says the program is running. `/readyz` (or `/ready`, for hosts such as Cloud Run that keep addresses ending in z) also checks the database. `/metrics` is for Prometheus and needs `METRICS_TOKEN`. Good alerts to set: `/readyz` failing for a minute, any `"level":"error"` in the logs, and no backup in 36 hours.

## Several servers

They can share one database with nothing else to set up. Live updates, limits, emails and morning jobs already work across all of them. Run one advice service beside each server, or one for all of them on the private network. Never open it to the internet. On hosts that put an idle server to sleep, set `JOBS_TOKEN` and call `POST /tasks` every few minutes.
