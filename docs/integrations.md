# Connecting other systems

## Card machines

Choose one under **Set up > Card machine**.

- **Separate card machine:** any machine from any company. Staff type the amount in.
- **Stripe card reader:** the amount goes to the reader by itself.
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

## Events to another system

Under **Set up > Send events**, give an `https://` address and a secret. Each event is a POST:

```json
{ "id": "412", "event": "sale.made", "data": { "id": "7f3...", "total": 1240 } }
```

Events: `sale.made`, `sale.refunded`, `stock.changed`, `product.saved`, `day.closed`. None of them names a person. The signature covers `` `${time}.${body}` ``. Answer 200 when you have it. Otherwise it is sent again with longer gaps, up to 8 times, so ignore an `id` you have already seen.

## Reading and changing a shop from your own system

Make a key under **Set up > Make a key**, tick what it may do, and send it as `Authorization: Bearer stk_...`.

| Address | Needs | |
| --- | --- | --- |
| `GET /api/v1/products` | `products:read` | Products, prices, barcodes and stock |
| `GET /api/v1/sales?from=2026-01-01&to=2026-01-31&after=` | `sales:read` | 500 at a time. Put `next` in `after` for more |
| `POST /api/v1/stock/deliveries` | `stock:write` | `{ "reference", "lines": [{ "code", "qty", "cost", "expiresOn" }] }` |
| `POST /api/v1/stock/counts` | `stock:write` | `{ "lines": [{ "code", "qty" }] }` |

Use `code` (a barcode) or `productId`. A bad line refuses the whole request.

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

What each kind must be able to do: payments `setup take lookup cancel refund`, catalogue `find`, events `send`, email `open`. The ones in `src/integrations` are short examples. A server that is missing one of these refuses to start.

## A different way to store passwords

Add it to `HASHERS` in `src/shared/Vault.js` and choose it in `security.hashing.algorithm`. Old passwords keep working and are renewed as each person signs in.
