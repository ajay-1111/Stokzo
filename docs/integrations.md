# Connecting other systems

## Card machines

Choose one under **Set up > Card machine**.

- **Separate card machine:** any machine from any company. Staff type the amount in.
- **Dojo, SumUp Solo, Square Terminal, Revolut Terminal and Stripe readers:** the amount goes to the machine by itself. [Shop hardware for beginners](hardware.md) says how to set each one up, and how to add a brand with a settings file.
- **Another payment company:** through a small bridge service, described next.
- **Practice machine:** no money moves. Amounts ending in 13p are declined and 17p are unclear.

### The bridge

You, or your payment company, run a small web service that answers these. Amounts are whole pence.

| Request | Send back |
| --- | --- |
| `GET /health` | any 200 answer |
| `POST /payments` `{ "id", "amount", "currency" }` | `{ "status", "ref", "message" }` |
| `GET /payments/{id}` | `{ "status", "message" }` |
| `POST /payments/{id}/cancel` | `{ "status", "message" }` |
| `POST /refunds` `{ "id", "payment", "amount" }` | `{ "status", "ref", "message" }` |

- `status` is `approved` or `declined`. Anything else is treated as unclear, and the till asks again.
- **The same `id` twice is the same payment.** Never charge again.
- Answer `declined` to a cancel only when the payment can no longer go through.

Every request carries `X-Stokzo-Time` (seconds) and `X-Stokzo-Signature`. Check both, and refuse a time more than five minutes old:

```js
const expected = createHmac('sha256', secret).update(`${time}.${method}.${path}.${body}`).digest('hex'); // body is empty for GET
```

## Product names for barcodes

There is no free, official list of UK products with prices. Under **Set up > Product lookup** choose one of these:

- **Stokzo shared list:** shops that join share names and barcodes, never prices or who they are. A name appears once three businesses agree on it.
- **Open Food Facts:** free and run by volunteers. No prices.
- **Your supplier's own service:** any web address that answers with JSON.

A wholesaler's price file can be imported in **Edit everything**. A file you are licensed to use for every shop is loaded with `node scripts/load-catalogue.js`.

## Checking the emails

`node scripts/sample-emails.js --save samples` makes one page showing every email. With `--to` it sends them.

## Events to another system

Under **Set up > Send events**, give an `https://` address and a secret. Each event is a POST:

```json
{ "id": "412", "event": "sale.made", "data": { "id": "7f3...", "total": 1240 } }
```

Events: `sale.made`, `sale.refunded`, `stock.changed`, `product.saved`, `day.closed`. None of them names a person. The signature covers `` `${time}.${body}` ``. Answer 200 when you have it. Otherwise it is sent again with longer gaps, up to 8 times, so ignore an `id` you have already seen.

## Delivery apps

Uber Eats, Deliveroo and Just Eat each need two things: their approval of your shop, and the details they then give you.

1. Apply to the company as a partner. This can take weeks.
2. In **Set up**, make a key and tick *Send in customer orders*.
3. Give the company this address: `https://your-stokzo/api/hooks/uber/YOUR-KEY` (or `deliveroo`, or `justeat`).
4. Type the details they gave you under **Set up > Ordering ahead**.
5. Place their test order before you go live.

Every message must carry the company's own signature, or it is refused. Where each company puts its order details is described in [`config/delivery-apps`](../config/delivery-apps), so a change by them, or a new app, needs no code. These files follow the public instructions and have not met a real order yet.

## Xero and QuickBooks

1. Make an app at developer.xero.com or developer.intuit.com. Its redirect address is this server's own address, exactly as in `APP_URL`, with a `/` at the end.
2. In **Set up > Accounts package**, type its client ID and secret.
3. In **Money > Accountant**, type the account codes your accountant gives you, then sign in and agree.

Each finished day then goes across once, as a journal that balances. With neither, download the same figures as a file.

## Text messages and shelf labels

A call for help can also send a text, with an account at twilio.com. Electronic shelf labels hear about each new price at an address you choose. In the format, `{code}`, `{name}`, `{price}`, `{pence}`, `{unit}` and `{offer}` are filled in.

## Reading and changing a shop from your own system

Make a key under **Set up > Make a key**, tick what it may do, and send it as `Authorization: Bearer stk_...`.

| Address | Needs | |
| --- | --- | --- |
| `GET /api/v1/products` | `products:read` | Products, prices, barcodes and stock |
| `GET /api/v1/sales?from=2026-01-01&to=2026-01-31&after=` | `sales:read` | 500 at a time. Put `next` in `after` for more |
| `POST /api/v1/stock/deliveries` | `stock:write` | `{ "reference", "lines": [{ "code", "qty", "cost", "expiresOn" }] }` |
| `POST /api/v1/orders` | `orders:write` | `{ "reference", "name", "phone", "total", "lines": [{ "code", "name", "qty", "price" }] }`. An order already paid for elsewhere. It waits on the till like any other |
| `POST /api/v1/stock/counts` | `stock:write` | `{ "lines": [{ "code", "qty" }] }` |
| `POST /api/v1/temperatures` | `temperatures:write` | `{ "readings": [{ "sensor", "value", "at" }] }`, in °C. Up to 200 at a time |

Use `code` (a barcode) or `productId`. When a product's `soldBy` is `weight`, its price is for a kilogram and every quantity is in grams. `total` never includes gift cards sold, lottery or other services. A bad line refuses the whole request.

## Fridge sensors

Many sensors can only open a web address. Give them this one, with a key that has only `temperatures:write`:

```
https://your-address/api/hooks/temperature/KEY?sensor=beer-1&temp=4.5
```

`POST` with `{ "sensor", "value", "at" }` works too. `sensor` is the name typed in **Checks > Fridges**. Without `at`, the time it arrives is used.

## Wholesalers

For a wholesaler who has agreed to it, an owner types two addresses and a key in **Stock helpers > Cheapest trip > Connect**.

- **Prices:** Stokzo sends `GET` once a day with `Authorization: Bearer KEY`. Answer with CSV or JSON: `[{ "code", "name", "pack", "price" }]`. `price` is pounds for one pack, without VAT.
- **Orders:** Stokzo sends `POST` with `{ "account", "id", "shop", "note", "lines": [{ "code", "name", "qty", "pack" }] }` and the same `Idempotency-Key` each time it tries. Answer with any 2xx status. Never treat the same key as a second order.

## Digital proof of age

The law asks for a service on the government's register. Stokzo talks to it, or to a small program your installer puts in front of it, in this format:

- `POST /checks` with `{ "id", "age": 18 }`. Answer `{ "id", "link" }`. The link is shown as a QR code, so keep it under 200 letters.
- `GET /checks/{id}`. Answer `{ "status": "waiting" }`, or `{ "status": "done", "old_enough": true, "age": 18 }`.

Both carry `Authorization: Bearer KEY`. Send nothing else about the person. Only a clear yes for the age that was asked counts.

## Monthly payment from shops

Off until you switch it on. In Stripe, make a webhook to `https://your-address/api/plan-events` for `checkout.session.completed`, `invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated` and `customer.subscription.deleted`. Switch on the customer portal. Then set `STRIPE_KEY` and `STRIPE_WEBHOOK_SECRET` in the server's environment, choose your prices under `plans` in the configuration, and set `plans.provider` to `stripe`. Try it with Stripe's test keys first.

## Your own plug-in

Write one file and name it in `PLUGINS`. The set-up form, checks, encryption and test button come from `fields`.

```js
// my-plugin.js        PLUGINS=./my-plugin.js npm start
export default ({ payments, catalogue, events, email }) => {
  catalogue.register({
    name: 'mywholesaler', title: 'My wholesaler', about: 'Looks barcodes up at My Wholesaler.',
    fields: [{ name: 'key', label: 'Account key', type: 'password', secret: true }],
    async find(code, { key }) { /* return { name, price } or null */ },
  });
};
```

What each kind must be able to do: payments `setup take lookup cancel refund`, catalogue `find`, events `send`, accounts `link finish send`, alerts `alert`, shelf `show`, email `open`. The ones in `src/integrations` are short examples. A server that is missing one of these refuses to start.

## A different way to store passwords

Add it to `HASHERS` in `src/shared/Vault.js` and choose it in `security.hashing.algorithm`. Old passwords keep working and are renewed as each person signs in.
