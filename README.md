<h1 align="center">Stokzo</h1>
<p align="center"><b>The till, stockroom and staff room for off-licences.</b><br>One screen for a single corner shop. The same app for a business with many.</p>
<p align="center">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-560a2b"> <img alt="Node 22" src="https://img.shields.io/badge/Node.js-22-7a1030"> <img alt="Python 3.13" src="https://img.shields.io/badge/Python-3.13-9c1433"> <img alt="PostgreSQL 16" src="https://img.shields.io/badge/PostgreSQL-16-cf3f1b">
</p>

![The Stokzo home page](docs/home.png)

| The owner sees today, live | The team sells in seconds |
| --- | --- |
| ![The owner's dashboard](docs/today.png) | ![The till](docs/till.png) |

## What it does

- **Sell:** scan, tap or type. Cash, card or both, offers, age checks, licensing hours, parked sales, refunds, and a screen for the customer. It keeps selling with no internet.
- **Customers:** loyalty points, gift cards, and receipts by email.
- **Other people's money:** lottery, PayPoint and parcels recorded apart from your sales, so the drawer still adds up.
- **By weight:** type it, read it from a scale, or scan the scale's own label.
- **Devices:** a step-by-step guide connects any till, scanner, receipt printer, drawer, card machine and scale, and finds them where a browser is allowed to.
- **Edit everything:** one screen to search and change prices, stock, offers, people and suppliers, many at once, with price history, shelf labels and undo.
- **Forgiving search:** wrong spelling still finds it, and names are corrected as you type.
- **Stock:** deliveries, use-by dates, counts, low-stock alerts, supplier orders, price-file import, and moves between shops.
- **See:** a live dashboard, nine kinds of report, and advice and a week-ahead forecast worked out from the shop's own numbers.
- **Money:** where it was lost, bills, whether next month's can be paid, a price or wage tried out first, and figures for the accountant, Xero or QuickBooks.
- **Safe and legal:** daily checks, product recalls, the staff file, a list of coming law changes, and one PDF for an inspector. Bottle deposits start by themselves in October 2027.
- **Sell more, waste less:** an order-ahead page, Uber Eats, Deliveroo and Just Eat, self-checkout, tabs, stickers for food near its date, and stock shared with neighbouring shops.
- **Check deliveries:** photograph the invoice, see what is missing or dearer, and ask for the money back.
- **Staff:** a silent help PIN, and the till in seven languages.
- **Team:** invitations, permissions, clocking in, rota, holidays, pay summaries before tax, a file for the accountant, and emails about shifts and hours.
- **Trust:** sealed records that show any tampering, privacy tools for UK GDPR, two-step sign-in, and encrypted backups.
- **Fit:** the same screens on phones, tills, laptops and large monitors. Tests measure every one at 23 sizes in three kinds of browser.
- **Connect:** card machines, barcode databases, stock systems and email, all chosen on a screen.

**[Open the design document](docs/lld.html)** for every feature with its flow diagram, steps, rules, refusals and tests, plus the data dictionary, role matrix and traceability. GitHub shows it as code, so download it and open it in a browser.

## What it is made of

| Part | Written in | Its job |
| --- | --- | --- |
| Screens | React | Everything people see and touch |
| Server | Node.js | Sign-in, rules, sales, stock, pay, printing, emails |
| Advice | Python (FastAPI) | Tips and the week ahead. It can only read, and the shop carries on if it stops |
| Database | PostgreSQL | Every record, kept apart shop by shop |

## Try it in two minutes

With Docker:

```sh
cp .env.example .env      # fill in the five empty values at the top
docker compose up --build
docker compose run --rm app node scripts/setup.js --demo
```

Without Docker, you need Node 22.13 or later and PostgreSQL 16:

```sh
npm ci && npm run build
export SECRET_KEY=$(npm run --silent key)
export DATABASE_ADMIN_URL=postgres://postgres:password@localhost/stokzo      # an empty database
export DATABASE_URL=postgres://stokzo_app:choose-one@localhost/stokzo
DATABASE_APP_PASSWORD=choose-one DATABASE_ADVICE_PASSWORD=choose-two npm run migrate
npm run demo
```

For advice as well (Python 3.11 or later), before `npm run demo` set `ADVICE_KEY` to any 32 characters or more, then in a second window with the same `ADVICE_KEY`:

```sh
pip install -r advice/requirements.txt
export ADVICE_DATABASE_URL=postgres://stokzo_advice:choose-two@localhost/stokzo
npm run advice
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

A new card machine is one settings file in [`config/card-machines`](config/card-machines), and a new till, scanner or printer is one line in [`config/devices.json`](config/devices.json). A new scale goes in [`config/scales.json`](config/scales.json), a delivery app in [`config/delivery-apps`](config/delivery-apps), a change in the law in [`config/laws.json`](config/laws.json), and a language in [`shared/languages`](shared/languages). See [docs/hardware.md](docs/hardware.md).

## How the code is laid out

```
web/                React screens, pictures and offline selling
shared/             prices, ages, barcodes and languages, used by the screens and the server
src/server/         requests, live updates, jobs, keys for other systems
src/modules/        one file for each feature
src/integrations/   plug-ins: cards, barcodes, events, email
src/shared/         classes that everything else uses
advice/             the Python service: tips and the week ahead
migrations/         the database
config/             every rule and limit
test/               server, Python and browser tests
deploy/             the Google Cloud service
```

## Tests

```sh
export TEST_DATABASE_ADMIN_URL=postgres://postgres:password@localhost:5432
npm test                       # the server
pip install -r test/requirements.txt && python3 -m playwright install
npm run test:python            # the advice service
npm run test:browser           # every screen; STOKZO_BROWSER=firefox or webkit for the others
```

They run against a real PostgreSQL that is made and thrown away. `npm test` also fails if a function has no comment, is copied, or holds a value that belongs in configuration, or if the design document no longer matches the code. How changes are made and released is in [CONTRIBUTING.md](CONTRIBUTING.md).

## Guides

| | |
| --- | --- |
| [Design document](docs/lld.html) | How everything works, with diagrams |
| [Shop hardware for beginners](docs/hardware.md) | What each device is, and how to connect it |
| [Connecting other systems](docs/integrations.md) | Cards, webhooks, the API and your own plug-ins |
| [Running it](docs/operations.md) | Backups, restores, keys, updates, faults |
| [Google Cloud](docs/google-cloud.md) | Putting it live in London |
| [Personal data](docs/data-protection.md) | What is held, and what the shop must do |
| [Security](SECURITY.md) | How it is protected, and how to report a problem |

## Before a real shop relies on it

- Try it with the shop's own scanner, printer, drawer, card machine and scale, and on its own till screen and phones. It has only been tested with stand-ins and copied screen sizes so far.
- Turn on two-step sign-in for every owner, and set up email and daily backups. The Set up screen lists what is missing.
- Register with the ICO, and copy the alcohol hours from the premises licence.
- Have an independent security test, and ask a lawyer and an accountant to check the wording, tax and wage settings.
- Uber Eats, Deliveroo, Just Eat, Xero, QuickBooks, text messages and electronic shelf labels were built from public instructions and tested with stand-ins. Each needs the shop's own account, and the delivery companies must approve the shop first.
- The silent help PIN is no replacement for 999. The law list is a reminder, not legal advice.
- Ask a native speaker to read the translations in [`shared/languages`](shared/languages).
- It is not connected to lottery or PayPoint terminals. It keeps the shop's own record of that money.
- It does not calculate tax or National Insurance and does not replace payroll software.

The font is Albert Sans, under the open licence in [`web/public/FONT-LICENCES.txt`](web/public/FONT-LICENCES.txt). The drawings are our own.
