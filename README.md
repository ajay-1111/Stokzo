# Stokzo

A till, stock, live owner dashboard, reports, staff hours and payslips for one UK off-licence. This is a tested base for a pilot, not a finished commercial product: read **Before a real shop uses it**.

## Who sees what

The home page has two doors, `#owner` and `#team`. The server checks every permission itself; hiding a button is never the only protection.

| | Employee | Manager | Owner |
| --- | --- | --- | --- |
| Till, stock, age checks, own hours and payslips | Yes | Yes | Yes |
| Use the till, open the drawer, book in deliveries, count stock | Set per person | Yes | Yes |
| Match manual sales, prices, records | No | Yes | Yes |
| Sales, profit and reports | If allowed | If allowed | Yes |
| Staff, pay, permissions, equipment, settings | No | No | Yes |

An owner who forgets their password: `npm run reset -- --email you@example.com` on the server.

## The look

The colours follow the 60-30-10 rule, set at the top of `public/style.css`:

- **60%** `--bg`: white, where people work.
- **30%** `--second`: a very pale tone, for the menu, search and basket.
- **10%** `--g`: Ember, a linear gradient from maroon through burgundy and red-orange to gold, for totals, main buttons and what is selected.

Amber (low stock) and red (errors) are signals only, so do not add more colours. The bar under each product shows stock left against what is needed until a week after the next delivery. Anyone can switch between the Ember, Orchid and Graphite gradients, or turn motion off, by tapping their name. Motion also stops for people whose device asks for less. The drawings are our own, in `public/art.js`. They have their own bright colours, on purpose, and do not follow the gradient. Every screen, pop-up and product has one. Emails are designed in `src/mail.js` and always include a plain text version. Mail apps cannot show SVG, so their pictures are PNG files in `public/email`, made from `emailArt` in `public/art.js`. On the owner's Today screen the shop sign shows the shop's name and its lights are on when somebody is clocked in. The font is Albert Sans, under the open licence in `public/FONT-LICENCES.txt`.

## Run it

You need Node 22.13 or later. The app itself has no required packages.

```
npm run demo        # creates a sample shop and starts on http://localhost:3000
npm test
```

| Demo sign-in | Password | Till PIN |
| --- | --- | --- |
| owner@demo.test | demo-owner-1 | 1111 |
| manager@demo.test | demo-manager-1 | 2222 |
| staff@demo.test | demo-staff-1 | 3333 |

The demo uses a practice card machine: totals ending in 13p are declined, and totals ending in 17p come back as "not clear".

Try these barcodes: `5000000000012` (lager), `5000000000043` (Merlot), `5000000000999` (not on the system). They are made up.

For a real shop, use an empty database:

```
DB_PATH=data/myshop.db npm run setup -- --shop "Your Shop" --name "Your Name" --email you@example.com
DB_PATH=data/myshop.db npm start
```

Never use the demo database for real trading. Its passwords are public.

## Set up a shop (no code)

Sign in as the owner and open **Set up**. It has five steps, with tests: scanner, printer and drawer, card machine, shop rules, and a safety check.

- **Scanner:** any USB or Bluetooth scanner that types like a keyboard. The test learns its speed, any extra letters it adds, and whether it presses Enter, Tab or nothing. This is saved on each till.
- **Printer and drawer:** an ESC/POS receipt printer by network, Windows share, or Mac/Linux printer name. The drawer plugs into the printer. The computer beside the printer runs the print helper; **Get print helper token** shows the exact command. It needs this folder and Node.
- **Card machine:** any separate machine works straight away. Stripe smart readers can be linked, so the amount is sent automatically and refunds go back to the card.

## Server settings

| Variable | Purpose |
| --- | --- |
| `PORT`, `HOST`, `DB_PATH` | Defaults: 3000, all networks, `data/shop.db` |
| `APP_URL` | Public address. Use `https://` so cookies and sign-ins are protected |
| `SMTP_URL`, `MAIL_FROM` | Email sending. Run `npm install` first. Without these, emails are only marked `not_sent` |
| `SECRET_KEY` | 32 random bytes in base64. If unset, one is made in `secret.key` beside the database |
| `BACKUP_DIR`, `LOG_DIR` | Defaults: `backups` and `logs` beside the database |
| `TRUST_PROXY` | Set to `1` only behind your own proxy, so logs show real addresses |

**Keep a copy of `secret.key` (or `SECRET_KEY`) somewhere safe and separate from backups.** Without it, a restored backup cannot read the Stripe key, use two-step sign-in or check old records.

Offline mode and camera scanning need HTTPS on every device except `localhost`.

## Security and records

- Passwords and PINs are hashed. The Stripe key and two-step secrets are encrypted with a key kept outside the database.
- Every sale, refund, payslip, sign-in, settings change, drawer opening and refused action is recorded. Each record is chained to the one before it. **Records > Check all records** finds edits, deletions and missing entries.
- The daily owner email carries a seal. An old seal shows whether the end of the log was cut off. This makes tampering visible; it cannot stop someone who controls the server and holds the key.
- Request logs are kept for 30 days and never contain passwords, PINs or request contents.
- A backup is made daily and kept for 14 days on the same machine. Copy them elsewhere.

## How the code is laid out

| File | Job |
| --- | --- |
| `src/schema.sql` | Database, including triggers that stop completed sales being edited or deleted |
| `src/sales.js` | Selling rules, payments, refunds, manual sales, shifts |
| `src/stock.js` | Products, deliveries, reorder sums, alerts |
| `src/people.js` | Staff, hours, payslips |
| `src/reports.js` | Dashboard, reports, records |
| `src/cards.js` | **Card machines.** Add another company here |
| `src/hardware.js` | Receipt and drawer commands |
| `src/settings.js` | Everything on the Set up screen, two-step sign-in |
| `src/vault.js` | Encryption, record chain, sign-in codes |
| `src/insights.js` | "Worth knowing" rules on the dashboard |
| `src/log.js` | Request log |
| `src/server.js` | Routes and who may use them |
| `public/rules.js` | Price, VAT, age and barcode rules shared by the till and server |
| `public/app.js` | All screens |

Rules worth keeping:

- Money is whole pence. Never use decimals.
- Correct a sale or payslip by adding a new entry. HMRC can penalise anyone who supplies software that hides sales, so do not remove the triggers.
- The till creates each sale's id, so resending a sale can never count it twice.
- A sale made offline is never rejected for breaking a selling rule. It is saved and flagged for the owner.
- PIN sign-ins act as staff. Pay, reports and settings need a password.
- A customer's date of birth is checked and thrown away.

## Before a real shop uses it

1. **Card payments.** The Stripe link follows Stripe's documentation and passes tests against a stand-in, but has not taken a real payment. Try it with a Stripe test key and reader first. Other linked companies need their own entry in `src/cards.js`.
2. **Real hardware.** Network printing was tested against a simulated printer. Windows, Mac and Linux USB printing are written but untested. Try your exact models.
3. **Payroll.** The app works out gross pay only. Tax, National Insurance and pension must come from HMRC-recognised payroll software. Holiday, sick pay and overtime rates are not included.
4. **Rules that change.** Check the minimum wage table in `src/people.js` every April. VAT rates are set by category, so check products whose rate differs.
5. **Alcohol floor price.** Enter duty plus VAT per product. The app enforces the figure but does not calculate it.
6. **Security and data.** Use HTTPS, an independent security test, automatic off-site copies of the backups, staff privacy notices and data-deletion rules. The database file is not encrypted, so encrypt the disk.
7. **Licensing advice.** Have a solicitor confirm the age and licence rules. The defaults suit England and Wales.

## Not built yet

Several shops under one owner, linked wholesaler price files, invoice photo reading, digital ID, the October 2027 bottle deposit, offers across different products, a customer-facing screen, rota and holidays, password reset by email, subscription billing, and extra languages.

SQLite suits one shop on one server. Node marks its built-in SQLite as experimental, so move to PostgreSQL before hosting many shops. Every table already carries a shop id.
