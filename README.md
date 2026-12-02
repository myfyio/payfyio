# @fyio/payfyio

> Unified, type-safe payment gateway for Node.js & TypeScript.

One API for the payment providers your customers actually use — global gateways (Stripe, PayPal), SaaS / digital-product checkout (Polar.sh, Lemon Squeezy), crypto checkout (Coinbase Commerce — BTC, ETH, USDC, …), Turkish rails (Iyzico, PayTR, Parampos, Sipay, QNBpay) and thirteen Turkish bank Virtual POS integrations (Akbank, Garanti, İş Bankası, Ziraat, Halkbank, TEB, Şekerbank, Yapı Kredi, Albaraka Türk, Kuveyt Türk, VakıfBank, Denizbank, QNB). Switch providers without rewriting code.

[![npm](https://img.shields.io/npm/v/@fyio/payfyio)](https://www.npmjs.com/package/@fyio/payfyio)
[![license](https://img.shields.io/npm/l/@fyio/payfyio)](./LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue)](https://www.typescriptlang.org/)
[![GitHub](https://img.shields.io/badge/source-github-181717?logo=github)](https://github.com/myfyio/payfyio)

> 📦 **Renamed in v0.4.0.** The unscoped [`payfyio`](https://www.npmjs.com/package/payfyio) package is **deprecated** — please migrate to `@fyio/payfyio`. All API/code is identical; only the install name changed.

---

## Install

```bash
npm install @fyio/payfyio

# or: pnpm add @fyio/payfyio / yarn add @fyio/payfyio / bun add @fyio/payfyio

```

## Quick start

```typescript
import { Payfyio } from '@fyio/payfyio';

const payment = new Payfyio({
  mode: 'sandbox', // test hosts; 'production' is the default when omitted
  providers: {
    iyzico: {
      enabled: true,
      config: {
        apiKey: process.env.IYZICO_API_KEY!,
        secretKey: process.env.IYZICO_SECRET_KEY!,
      },
    },
  },
});

const address = { contactName: 'John Doe', city: 'Istanbul', country: 'Turkey', address: 'Maslak, Istanbul' };

// 3D Secure init — compute the amount on your server, never take it from the browser
const result = await payment.use('iyzico').initThreeDSPayment({
  price: '100.00',
  paidPrice: '100.00',
  currency: 'TRY',
  basketId: 'order-1001',
  conversationId: 'order-1001',
  callbackUrl: 'https://yoursite.com/callback',
  paymentCard: {
    cardHolderName: 'John Doe',
    cardNumber: '5528790000000008', // iyzico sandbox test card
    expireMonth: '12',
    expireYear: '2030',
    cvc: '123',
  },
  buyer: {
    id: 'BY-1',
    name: 'John',
    surname: 'Doe',
    email: 'john@example.com',
    gsmNumber: '+905350000000',
    identityNumber: '74300864791',
    registrationAddress: 'Maslak, Istanbul',
    ip: '85.34.78.112',
    city: 'Istanbul',
    country: 'Turkey',
  },
  shippingAddress: address,
  billingAddress: address,
  basketItems: [
    { id: 'BI-1', name: 'Item', category1: 'General', price: '100.00', itemType: 'PHYSICAL' },
  ],
});
// Serve result.threeDSHtmlContent; the bank posts back to callbackUrl →
// payment.use('iyzico').completeThreeDSPayment(callbackBody)

// Refund
const refund = await payment.use('iyzico').refund({
  paymentId: '12345',
  price: '50.00',
  currency: 'TRY',
  ip: '1.2.3.4',
});
```

`basketId`, `paymentCard`, `buyer` (including `gsmNumber`), `shippingAddress`,
`billingAddress` and `basketItems` are required on every payment request.
Each provider config takes only the keys that provider reads — e.g. Stripe
needs `secretKey` only, Coinbase/Polar/Lemon Squeezy `apiKey` only, and the
banks their own fields (see the provider pages).

## Supported providers

23 providers behind one `PaymentProvider` API. Every provider implements
`createPayment`, `initThreeDSPayment`, `completeThreeDSPayment`, `refund`,
`cancel` and `getPayment`; the rest are optional capabilities that throw
`"… not supported by this provider"` where a provider doesn't override them.

| Provider | 2D | 3D Secure | Refund | Cancel | BIN check | Installments | Pre-auth | Payout | Submerchants & split | `verifyCredentials` | `verifyWebhook` |
| -------- | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: | :-: |
| Iyzico | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | ✓ | ✓ | ✓ |
| Stripe | ✓ | ✓ (SCA) | ✓ | ✓ | — | — | ✓ | ✓ | ✓ (Connect) | ✓ | ✓ |
| Sipay, QNBpay | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | ✓ | — |
| PayPal | — | ✓ (approval) | ✓ | ✓ | — | — | — | — | — | ✓ | — |
| PayTR | — | ✓ (iframe) | ✓ | — | ✓ | ✓ | — | — | — | — | — |
| Parampos | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | — |
| Akbank | ✓ | ✓ | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — |
| Coinbase | — | ✓ (hosted) | — | ✓ | — | — | — | — | — | — | ✓ |
| Polar.sh | — | ✓ (hosted) | ✓ | ✓ | — | — | — | — | — | — | ✓ |
| Lemon Squeezy | — | ✓ (hosted) | ✓ | — | — | — | — | — | — | — | ✓ |
| Garanti BBVA | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | — | — |
| İş Bankası, Ziraat, Halkbank, TEB, Şekerbank (EST) | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | — | — |
| Yapı Kredi, Albaraka Türk | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | — | — |
| Kuveyt Türk | — | ✓ | ✓ | ✓ | — | — | — | — | — | — | — |
| VakıfBank, Denizbank, QNB | ✓ | ✓ | ✓ | ✓ | — | — | — | — | — | — | — |

> `2D` = direct (non-secure) card charge via `createPayment`. PayTR, PayPal,
> Coinbase, Polar, Lemon Squeezy and Kuveyt Türk only support the
> secure/approval/hosted flow (`initThreeDSPayment`). Coinbase refunds are
> done from its dashboard; Lemon Squeezy has no cancel endpoint (unpaid
> checkouts expire). `capture: false` is ignored (immediate charge) by
> providers without pre-auth. Garanti BBVA also supports bank-run recurring
> payments (`initRecurringPayment`). Bank Virtual POS integrations other than
> Garanti have not had a real sandbox round trip yet — run one before going
> live. Full matrix: [payfyio.com/docs/guides/capabilities](https://payfyio.com/docs/guides/capabilities).

## Marketplace, pre-auth, payouts & webhooks

```typescript
import { verifyWebhook, toMinor, formatMinor } from '@fyio/payfyio';

// Pre-auth: hold now, capture or release later (iyzico, Stripe, Sipay, QNBpay)
const auth = await payment.stripe.createPayment({ ...request, capture: false });
await payment.stripe.capturePayment({ paymentId: auth.paymentId!, amountMinor: 8000, currency: 'TRY' });
// or: await payment.stripe.voidAuthorization({ paymentId: auth.paymentId! });

// Split (iyzico per basket item, Stripe Connect destination charge)
await payment.stripe.createPayment({
  ...request, // price: '100.00'
  split: [{ submerchantId: 'acct_123', amountMinor: 9000 }], // 90.00 to the seller
  platformCommissionMinor: 1000,                              // 10.00 kept — must add up
});

// Payout to a connected account (Stripe)
await payment.stripe.payout({ to: { accountId: 'acct_123' }, amountMinor: 5000, currency: 'TRY', reference: 'settle-42' });

// Webhooks: verify the signature and get a normalized PayfyioEvent
const event = verifyWebhook('stripe', rawBody, headers, process.env.STRIPE_WEBHOOK_SECRET!);
if (event.type === 'payment.succeeded') { /* … */ }

// Money helpers: decimal strings ↔ integer minor units (JPY/KWD aware)
toMinor('100.00', 'TRY'); // 10000
formatMinor(10000, 'TRY'); // '100.00'

// Check that keys are accepted without moving money (Stripe, PayPal, iyzico, Sipay, QNBpay)
const check = await payment.stripe.verifyCredentials(); // { ok: true } | { ok: false, reason }
```

`idempotencyKey` on mutating requests maps to Stripe's `Idempotency-Key`
(and to iyzico's `conversationId` when you don't pass one). Splitting money to
third parties and payouts need a licensed provider / custody arrangement — the
library only sends the instructions.

## PayPal

PayPal needs no SDK and no PayPal-specific code on your side — payfyio talks to
PayPal's REST API over HTTPS using only your credentials. Get a **Client ID**
and **Secret** from the
[PayPal Developer Dashboard](https://developer.paypal.com/dashboard/) →
**Apps & Credentials** → **Create App** (pick Sandbox for testing, Live for
production), then pass them like any other provider:

```typescript
const payment = new Payfyio({
mode: 'sandbox', // 'production' for live
providers: {
paypal: {
enabled: true,
config: {
apiKey: process.env.PAYPAL_CLIENT_ID!, // Client ID
secretKey: process.env.PAYPAL_CLIENT_SECRET!, // Secret
},
},
},
});
```

Unlike card providers, PayPal approves the payment on its own hosted page, so
the flow is **redirect → approve → capture** (three calls, no card data ever
touches your server):

```typescript
// 1. Create the order. Returns HTML that redirects the buyer to PayPal,
//    plus the order id (paymentId) — persist it against your order.
const init = await payment.use('paypal').initThreeDSPayment({
price: '10.00',
paidPrice: '10.00',
currency: 'USD',
callbackUrl: 'https://yoursite.com/paypal/return', // PayPal sends the buyer back here
basketId: 'order-123',
conversationId: 'order-123',
buyer: { id: 'order-123', name: 'Jane', surname: 'Doe', email: 'jane@example.com', ip: '1.2.3.4', city: 'San Jose', country: 'US', identityNumber: '00000000000', registrationAddress: 'N/A' },
basketItems: [{ id: 'i1', name: 'Item', category1: 'General', price: '10.00', itemType: 'VIRTUAL' }],
});
// Send the buyer to PayPal — serve init.threeDSHtmlContent, or pull the URL out of it.

// 2. The buyer approves on PayPal and is redirected back to callbackUrl with
//    ?token=<orderId> (same value as init.paymentId).

// 3. Capture the money. Pass the order id as `token`.
const result = await payment.use('paypal').completeThreeDSPayment({ token: init.paymentId });
// result.status === 'success' → captured; the transaction now appears in both
// the buyer's and your business PayPal accounts.
```

> A `pending`/`CREATED` order that is never approved+captured produces **no
> transaction** — it just expires. `refund()` and `cancel()` work as usual
> after a capture.

## HTTP handler

Drop-in REST endpoints — works with Next.js, Express, or any Node framework.

> ⚠️ **Protect it and price on the server.** Without hooks the handler has no
> authentication and charges whatever amount the request body says. Since
> 0.14.1 you can pass `authorize` (return `false` → `401`) and `beforePayment`
> (replace the body with server-computed amounts); in production it logs a
> one-time warning when `authorize` is missing. Never take the price from the
> browser — compute it from your own order records.

```typescript
// app/api/pay/[...path]/route.ts (Next.js App Router)
import { NextRequest, NextResponse } from 'next/server';
import { Payfyio } from '@fyio/payfyio';

const payment = new Payfyio({
  mode: 'sandbox',
  providers: {
    iyzico: {
      enabled: true,
      config: {
        apiKey: process.env.IYZICO_API_KEY!,
        secretKey: process.env.IYZICO_SECRET_KEY!,
      },
    },
  },
  handler: {
    // Bank 3DS callbacks come from the shopper's browser without your session —
    // let them through by action (their signature is verified by the provider).
    // Yapı Kredi, Albaraka, Denizbank and QNB need the amount from your records:
    // complete those from your own route, not this catch-all.
    authorize: async (req, { action }) =>
      action === 'callback' || action === 'payment/complete-3ds' || (await isSignedIn(req.headers)),
    // Charge routes: the amount comes from your database, not the client.
    beforePayment: async (_req, body) => {
      const order = await db.order.find(body.conversationId);
      return { ...body, price: order.total, paidPrice: order.total, basketItems: order.items };
    },
  },
});

async function handler(req: NextRequest) {
  const res = await payment.handler.handle({
    method: req.method,
    url: req.url,
    headers: Object.fromEntries(req.headers.entries()),
    body: await req.json().catch(() => undefined),
  });
  return NextResponse.json(res.body, { status: res.status });
}

export const GET = handler;
export const POST = handler;
```

Exposes:

- `POST /api/pay/:provider/payment`
- `POST /api/pay/:provider/payment/init-3ds`
- `POST /api/pay/:provider/callback`
- `POST /api/pay/:provider/refund`
- `POST /api/pay/:provider/cancel`
- `POST /api/pay/:provider/bin-check`
- `POST /api/pay/:provider/installment`
- `GET  /api/pay/health`

## Logging & retry

```typescript
const payment = new Payfyio({
mode: 'sandbox',
logger: {
debug: (msg, meta) => console.debug(msg, meta),
info: (msg, meta) => console.info(msg, meta),
error: (msg, err, meta) => console.error(msg, err, meta),
},
retry: {
attempts: 3,
delay: 1000,
statusCodes: [429, 503],
},
providers: { /* ... */ },
});
```

## Security events

payfyio surfaces security-relevant signals — a 3DS callback that fails
signature verification (a likely forgery attempt), repeated provider HTTP
errors, a misconfiguration — through a hook that runs on **your** server.
payfyio never sends this data anywhere itself; you decide whether to log it,
alert on it, or forward it.

```typescript
import { Payfyio, consoleNotifier, webhookNotifier } from '@fyio/payfyio';

const payment = new Payfyio({
  providers: { /* ... */ },

  // Raw hook — called for every event. Best-effort: throwing here can never
  // break a payment.
  onSecurityEvent: (event) => {
    if (event.severity === 'critical') {
      // e.g. someone is POSTing forged "paid" callbacks
      myAlerting.page(event);
    }
  },

  // Ready-made handlers. Each de-dupes identical events (default 5-min window)
  // so a burst can't spam you.
  securityNotifiers: [
    consoleNotifier({ minSeverity: 'warn' }),
    webhookNotifier({
      url: 'https://ops.example.com/payfyio-alerts',
      minSeverity: 'critical',
      headers: { Authorization: 'Bearer <token>' },
    }),
  ],
});
```

Send the alert email from your own webhook endpoint (SMTP, Resend, Slack — your
choice). payfyio stays dependency-light and never holds your mail credentials.

**Event types:** `callback_verification_failed` (critical), `provider_http_error`,
`config_invalid`, `retry_suppressed`, `custom`.

**Never contains** card numbers, CVV, expiry, or secret keys — and you should
keep it that way if you emit your own events via `payment.emitSecurityEvent(...)`.

## Documentation

Full docs, provider-specific guides, and API reference:

**[https://payfyio.com](https://payfyio.com)**

## Security & network

payfyio is an HTTP client for payment gateways, so security scanners will
correctly flag it for **network access**, **outbound URLs**, and
**environment-variable access**. That behaviour is the whole point of the
library — here is exactly what it does:

- **Outbound calls only to providers you enable.** Each provider talks to its
  own official endpoint (e.g. `api.stripe.com`, `api.iyzipay.com`,
  `*.garantibbva.com.tr`). The full list is in the source under
  `src/providers/*`. Nothing is sent anywhere else.
- **Sandbox vs. production** is chosen by `mode` — sandbox hits the providers'
  test hosts, production hits the live hosts.
- **Credentials** (API keys, store keys) are supplied by you via the
  constructor config and are only ever sent to the matching provider over
  HTTPS. payfyio does not read them from disk and does not phone home.
- **HTTP client:** [`axios`](https://www.npmjs.com/package/axios) is the only
  runtime dependency. Any "unmaintained sub-dependency" / "uses eval" scanner
  notes you see come from axios's transitive tree, not from payfyio's code.

## Contributing

Issues and PRs welcome — see [CONTRIBUTING.md](./CONTRIBUTING.md).

## Our other projects

Built by the same team — same design philosophy (typed, batteries-included,
zero-config-where-it-matters):

| Project | What it does |
|---|---|
| 🌐 **[Basefyio](https://basefyio.com)** | Postgres-as-a-service. One-click setup, branch databases, point-in-time recovery, generous free tier. The DB behind Payfyio Cloud itself. |
| 🚀 **[Buildfyio](https://buildfyio.com)** | Deploy platform — push to git and it builds and ships your apps, with env vars, custom domains, logs, CI runs and cron jobs. Payfyio Cloud's site, dashboard, admin and API run on it. |
| 🔐 **[Authfyio](https://kolaylogin.com)** | Drop-in authentication for Next.js / Node — email/password, OAuth (GitHub, Google), magic links, sessions. |
| ✉️ **[tsmartSend](https://tsmartsend.com)** | Email API for developers — send transactional email from your own domains with one API call and follow every delivery, bounce, open and click. Payfyio Cloud sends its emails through it. |
| ☁️ **[@fyio/payfyio-cloud](https://www.npmjs.com/package/@fyio/payfyio-cloud)** | Typed SDK for the Payfyio Cloud dashboard API — manage projects, credentials, members, payments programmatically. |

More to come — follow [@payfyio](https://twitter.com/payfyio) for releases.

## License

MIT
