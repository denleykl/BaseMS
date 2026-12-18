# M-Pesa through mpesa-daraja-kit

Two services, two databases, one signed HTTP call. `mpesa-daraja-kit` talks to Safaricom and keeps the Daraja keys. This app never sees them.

```
Safaricom  ->  mpesa-daraja-kit  ->  POST /api/webhooks/billing/mpesa-daraja-kit  ->  BillingEvent, Subscription
```

## The signature

Identical in both directions and in both projects:

```
X-Webhook-Event-Id:  evt_01H...
X-Webhook-Timestamp: 1700000000
X-Webhook-Signature: t=1700000000,v1=<hex hmac_sha256(secret, "1700000000." + rawBody)>
```

The timestamp must be within 300 seconds. Sign again with a fresh timestamp on every retry, and keep the event id.

## The body

> **Check this against your kit.** The header format above is your specification. The body is this project's own: the brief did not include the kit's payload, so either map to it in the kit or change `billingWebhookSchema` in `src/server/services/billing.service.ts`.

```json
{
  "eventId": "evt_01H...",
  "type": "payment.succeeded",
  "occurredAt": "2026-12-17T14:00:00Z",
  "data": {
    "organizationId": "the workspace id",
    "amountMinor": 250000,
    "currency": "KES",
    "planTier": "STARTER",
    "reference": "SGR7ABC123"
  }
}
```

- `eventId` must equal the `X-Webhook-Event-Id` header. Only the body is signed, so the body is what we trust.
- `amountMinor` is KES cents. Daraja reports whole shillings, so multiply by the integer 100.
- `reference` is a good place for the M-Pesa receipt number.

| `type` | Effect |
| --- | --- |
| `payment.succeeded` | Starts the plan for 30 days. Paying early adds 30 days to the current end date |
| `payment.failed` | `PAST_DUE`. The plan keeps working for 7 days after the period ends |
| `subscription.cancelled` | Ends with the paid period |
| anything else | Recorded as `IGNORED` |

## The answer

`200 { received, eventId, status, reason }` means stop retrying, whatever `status` says.

| Response | Meaning | Retry? |
| --- | --- | --- |
| 200 `PROCESSED` | Plan updated | No |
| 200 `REJECTED` | Underpaid or wrong currency; recorded, nothing unlocked | No, follow up with the customer |
| 200 with `Idempotency-Replayed: true` | Seen before, no effect | No |
| 400, 409, 422 | Bad shape, reused event id, or unknown workspace | No, fix the sender |
| 401 | Signature or clock | After checking both |
| 429, 5xx | Busy or down | Yes, with backoff |

## Set it up

1. Make a secret: `openssl rand -hex 32`.
2. Here: `BILLING_WEBHOOK_SECRETS="mpesa-daraja-kit:<secret>"`. In the kit: the same secret and this app's URL.
3. When you start an STK push, pass the workspace id and plan to the kit as metadata so it can send them back. Keep them out of `AccountReference`: it is short, and customers see it.
4. Test without Safaricom on `/dev`: send valid, duplicate, tampered, and underpaid events.

Start the STK push from this app's server, after checking `billing:manage`. Take the price from `PLANS`, never from the browser.

## Keep them separate

- Do not share a database or read each other's tables.
- Do not copy Daraja consumer keys, passkeys, or certificates here.
- Use a different secret per sender. Paystack and Flutterwave sign their own way: verify them in a small bridge that re-signs in this format, or add a verifier beside `ingestWebhook`.
