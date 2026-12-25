<h1 align="center">Stokzo</h1>
<p align="center"><b>The till, stockroom and staff room for off-licences.</b><br>One screen for a single corner shop. The same app for a business with many.</p>
<p align="center">
  <img alt="Node 22" src="https://img.shields.io/badge/Node.js-22-560a2b"> <img alt="PostgreSQL 16" src="https://img.shields.io/badge/PostgreSQL-16-9c1433"> <img alt="One required package" src="https://img.shields.io/badge/required_packages-1-cf3f1b">
</p>

![The Stokzo home page](docs/home.png)

| The owner sees today, live | The team sells in seconds |
| --- | --- |
| ![The owner's dashboard](docs/today.png) | ![The till](docs/till.png) |

## What it does

- **Sell:** scan, tap or type. Cash, card or both, offers, age checks, licensing hours, parked sales, refunds, and a screen for the customer. It keeps selling with no internet.
- **Stock:** deliveries, use-by dates, counts, low-stock alerts, supplier orders, price-file import, and moves between shops.
- **See:** a live dashboard, nine kinds of report, and advice worked out from the shop's own numbers.
- **Team:** invitations, permissions, clocking in, rota, holidays and payslips.
- **Trust:** sealed records that show any tampering, privacy tools for UK GDPR, two-step sign-in, and encrypted backups.
- **Connect:** card machines, barcode databases, stock systems and email, all chosen on a screen.

**[Open the design document](docs/lld.html)** for every feature with its flow diagram, steps, rules, refusals and tests, plus the data dictionary, role matrix and traceability. GitHub shows it as code, so download it and open it in a browser.

## Try it in two minutes

With Docker:

```sh
cp .env.example .env      # fill in SECRET_KEY, DB_ADMIN_PASSWORD and DB_APP_PASSWORD
docker compose up --build
docker compose run --rm app node scripts/setup.js --demo
```

Without Docker, you need Node 22.13 or later and PostgreSQL 16:

```sh
npm ci
export SECRET_KEY=$(npm run --silent key)
export DATABASE_ADMIN_URL=postgres://postgres:password@localhost/stokzo      # an empty database
export DATABASE_URL=postgres://stokzo_app:choose-one@localhost/stokzo
DATABASE_APP_PASSWORD=choose-one npm run migrate
npm run demo
```

Open http://localhost:3000 and sign in:

| Who | Email | Password | Till PIN |
| --- | --- | --- | --- |
| Owner | owner@demo.test | demo-owner-1 | 1111 |
| Manager | manager@demo.test | demo-manager-1 | 2222 |
| Employee | staff@demo.test | demo-staff-1 | 3333 |

For a real shop, start with an empty database and run `npm run setup -- --shop "Your Shop" --name "You" --email you@example.com --link`.

## Change anything without touching code

Every rule, limit, rate and date is in [`config/default.json`](config/default.json). Change one in three ways: a file, an environment value, or, for a shop's own choices, the Set up screen.

```sh
STOKZO__stock__coverDays=10 npm start
```

A new card company or stock system is one small file. See [docs/integrations.md](docs/integrations.md).

## How the code is laid out

```
public/             screens, pictures and offline selling
src/server/         requests, live updates, jobs, keys for other systems
src/modules/        one file for each feature
src/integrations/   plug-ins: cards, barcodes, events, email
src/shared/         classes that everything else uses
migrations/         the database
config/             every rule and limit
test/               unit, feature and security tests
```

## Tests

```sh
TEST_DATABASE_ADMIN_URL=postgres://postgres:password@localhost:5432 npm test
```

They run against a real PostgreSQL that is made and thrown away. `npm test` also fails if a function has no comment, is copied, or holds a value that belongs in configuration, or if the design document no longer matches the code. How changes are made and released is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Guides

| | |
| --- | --- |
| [Design document](docs/lld.html) | How everything works, with diagrams |
| [Connecting other systems](docs/integrations.md) | Cards, webhooks, the API and your own plug-ins |
| [Running it](docs/operations.md) | Backups, restores, keys, updates, faults |
| [Google Cloud](docs/google-cloud.md) | Putting it live in London |
| [Personal data](docs/data-protection.md) | What is held, and what the shop must do |
| [Security](SECURITY.md) | How it is protected, and how to report a problem |

## Before a real shop relies on it

- Try it with the shop's own scanner, printer, drawer and card machine. It has only been tested with stand-ins so far.
- Turn on two-step sign-in for every owner, and set up email and daily backups. The Set up screen lists what is missing.
- Register with the ICO, and copy the alcohol hours from the premises licence.
- Have an independent security test, and ask a lawyer and an accountant to check the wording, tax and wage settings.
- It does not calculate tax or National Insurance and does not replace payroll software.

The font is Albert Sans, under the open licence in [`public/FONT-LICENCES.txt`](public/FONT-LICENCES.txt). The drawings are our own.
