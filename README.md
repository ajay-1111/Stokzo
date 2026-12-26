<h1 align="center">Stokzo</h1>
<p align="center"><b>The till, stockroom, staff room and help desk for off-licences and corner shops.</b><br>One screen for a single shop. The same app for a business with many.</p>
<p align="center">Designed, built, tested and supported by <b>Ajay Reddy Gopu</b></p>

![The Stokzo home page](docs/home.png)

| The owner sees today, live | The team sells in seconds |
| --- | --- |
| ![The owner's dashboard](docs/today.png) | ![The till](docs/till.png) |

## What it is

A shop sells something, and the shelf, the takings, the order list and the accounts all change together. Stokzo runs in a browser and installs as an app on Windows, Android, iPad, Mac and Linux. It keeps selling when the internet stops.

## What it does

| For | It does |
| --- | --- |
| **Selling** | Scan, weigh, tap or type. Cash, card, gift cards and tabs. Offers, age checks, licensing hours, refunds, receipts and self-checkout |
| **Stock** | Deliveries checked from a photo, use-by dates, quick counts, orders to suppliers, price files, newspapers, several shops |
| **Money** | Live sales, reports, bills, where money was lost, whether next month can be paid, and figures for the accountant |
| **Customers** | Points, gift cards, an order-ahead page, and orders from delivery apps |
| **Staff** | Rota, hours, holidays, payslip records, permissions, a silent call for help, and the till in seven languages |
| **The law** | Age rules, daily checks, recalls, bottle deposits, records that show any tampering, and privacy tools |
| **Devices** | A guide that connects tills, scanners, printers, drawers, card machines and scales |
| **Help** | A contact page, live chat, and tickets with an email at every stage |
| **The people who run Stokzo** | A support desk that shows every shop's health, and puts things right with the owner's permission |

## How it is made

| Part | Its job |
| --- | --- |
| **Screens**, in React | Everything people see and touch, online or not |
| **Server**, in Node.js | Rules, sales, stock, pay, printing, emails and support |
| **Advice**, in Python | Tips and the week ahead. It can only read |
| **Database**, PostgreSQL | Every record, with each shop walled off from the others |

Shops choose their own settings on screen. Rules, dates and limits live in configuration, not in code, so a new law, card machine, language or device is one small file.

## Where to read more

| Guide | For |
| --- | --- |
| **[Design document](docs/lld.html)** | Every feature, with diagrams, rules, tests and how to install it on a till. Download it and open it in a browser |
| [Shop hardware for beginners](docs/hardware.md) | What each device is, and how to connect it |
| [Try it, change it, test it](docs/developing.md) | Developers |
| [Connecting other systems](docs/integrations.md) | Card machines, delivery apps, accounts and your own systems |
| [Running it](docs/operations.md) | Backups, updates, the support desk and faults |
| [Google Cloud](docs/google-cloud.md) | Putting it live in London |
| [Personal data](docs/data-protection.md) and [security](SECURITY.md) | What is held, and how it is protected |

The design document is made from the code itself. A change that is not described there cannot be released.

## Before a real shop relies on it

Stokzo has been tested automatically on every push, in three browsers and at 23 screen sizes, but not yet with real card machines, printers, scales, delivery apps or accounts packages. Try each one in a real shop first. Have an independent security test, and ask a lawyer and an accountant to check the wording, tax and wage settings. It does not work out tax or National Insurance, and it is not connected to lottery or PayPoint terminals.

## Contact

Use **Contact us** inside Stokzo. For a security problem, see [SECURITY.md](SECURITY.md).

The font is Albert Sans, under the open licence in [`web/public/FONT-LICENCES.txt`](web/public/FONT-LICENCES.txt). The drawings are our own.
