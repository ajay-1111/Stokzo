# Try it, change it, test it

For developers. Everything here runs on your own computer with a made-up shop.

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

Open http://localhost:3000. The last command prints the sign-ins for the made-up shop. They work only on your computer.

For the support desk, run `npm run support -- --name "You" --email you@example.com` and open the link it prints.

For a real shop, start with an empty database and run `npm run setup -- --shop "Your Shop" --name "You" --email you@example.com --link`.

## Change anything without touching code

Every rule, limit, rate and date is in [`config/default.json`](../config/default.json). Change one in three ways: a file, an environment value, or, for a shop's own choices, the Set up screen.

```sh
STOKZO__stock__coverDays=10 npm start
```

A new card machine is one settings file in [`config/card-machines`](../config/card-machines), and a new till, scanner or printer is one line in [`config/devices.json`](../config/devices.json). A new scale goes in [`config/scales.json`](../config/scales.json), a delivery app in [`config/delivery-apps`](../config/delivery-apps), a change in the law in [`config/laws.json`](../config/laws.json), and a language in [`shared/languages`](../shared/languages). See [docs/hardware.md](hardware.md).

## How the code is laid out

```
web/                React screens, pictures and offline selling
shared/             prices, ages, barcodes and languages, used by the screens and the server
src/server/         requests, the support desk, live updates, jobs, keys for other systems
src/modules/        one file for each feature
src/integrations/   plug-ins: cards, barcodes, events, email
src/shared/         classes that everything else uses
advice/             the Python service: tips and the week ahead
migrations/         the database
config/             every rule and limit
test/               server, Python and browser tests
legal/              the words shops agree to, one file for each page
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

They run against a real PostgreSQL that is made and thrown away. `npm test` also fails if a function has no comment, is copied, or holds a value that belongs in configuration, or if the design document no longer matches the code. How changes are made and released is in [CONTRIBUTING.md](../CONTRIBUTING.md).
