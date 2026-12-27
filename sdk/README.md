# @talalevel/sdk

[TalaLevel](https://talalevel.com) from TypeScript: leads, calls, texts, emails, deals, contracts and the rest of a sales
team's work, every operation of the API with typed input and answers. It runs in Node 20.3 or later, Bun and edge servers,
and has no dependencies.

```sh
npm install @talalevel/sdk
npx talalevel login --env .env   # an owner opens a link and says yes; the key goes into .env as TALALEVEL_KEY
```

```ts
import { TalaLevel } from "@talalevel/sdk";

const tala = new TalaLevel(); // reads TALALEVEL_KEY, or give it { key }

for await (const lead of tala.leads.list({ status: "Interested" })) console.log(lead.name);

const { deal } = await tala.deals.move({ id: 12, stage_id: 9 });
```

A key belongs on your server. Never put one in a web page or an app you hand out.

## What it does for you

- **Pages** are followed when you loop over a list. Await it for one page.
- **Repeats** are safe: each change carries an `Idempotency-Key` that stays the same while the client asks again.
  One that failed on our side and may have gone through is not asked again: its error's `body.retry` is `after_looking`.
- **Trying first**: `await tala.leads.trash.try({ id: 12 })` says what would happen and changes nothing. Your editor offers
  `.try` on every operation that can.
- **Errors** are a `TalaLevelError` with `status`, `code`, `fields` and `request_id`.
- **Webhooks**: `await verifyWebhook(body, headers, secret)` gives the event with its own type, or throws.
- **Clients**: an agency's key works in each client that let it. `tala.for(73)` is the same client for that workspace, or give
  `client` to the constructor.
- **Anything else**: `await tala.api("GET", "/leads?limit=2")`.

## A webhook, checked

```ts
import { verifyWebhook } from "@talalevel/sdk";

export async function POST(request: Request) {
  const event = await verifyWebhook(await request.text(), request.headers, process.env.TALALEVEL_WEBHOOK_SECRET!);
  console.log(event.type);
  return new Response(null, { status: 204 });
}
```

## More

- [Guide](https://talalevel.com/docs/typescript/) and [every operation](https://talalevel.com/docs/api/)
- [`@talalevel/phone`](https://www.npmjs.com/package/@talalevel/phone): the phone in your own page
- [`talalevel`](https://www.npmjs.com/package/talalevel): the same operations from a terminal or a coding agent
- The whole documentation as text, for an AI: https://app.talalevel.com/api/v1/llms.txt
