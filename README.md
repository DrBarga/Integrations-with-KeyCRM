# KeyCRM Integration
The service covers the three flows from the task:

- product and variant matching between the site and KeyCRM by SKU;
- stock synchronization from KeyCRM to the site;
- order transfer from the site to KeyCRM, with duplicate protection.

## Current Status

The code part is ready. I connected both APIs and checked them

What I verified:

- the site API is available at `http://178.105.53.170:5007/v1`;
- product groups, offers, inventory, and orders are readable from the site API
- the KeyCRM token works
- KeyCRM order source `id=1` exists and is named "Сайт"
- local SKU matching works
- build, tests, and lint pass

One important data issue remains: during the last matching run, only `13` SKUs matched between the site and KeyCRM. The integration itself works, but full stock and order sync for the whole catalog needs the KeyCRM catalog to use the same SKUs as the site

## Setup

```bash
npm install
copy .env.example .env
npm run dev
```

The `.env` file contains local secrets and must not be committed. The KeyCRM token should be placed in `KEYCRM_API_TOKEN` without the `Bearer` prefix.

Main environment values:

```env
KEYCRM_API_URL=https://openapi.keycrm.app/v1
KEYCRM_API_TOKEN=...
KEYCRM_SOURCE_ID=1
KEYCRM_WAREHOUSE_ID=1

SITE_API_URL=http://178.105.53.170:5007/v1
SITE_WAREHOUSE_ID=69ef30920fb27cd05f427280

WEBHOOK_SECRET=local-keycrm-webhook-secret
STATE_FILE=./data/integration-state.json
```

## Commands

```bash
npm run sync:products
npm run sync:stocks
npm run sync:orders
npm test
npm run build
npm run lint
```

Command details:

- "sync:products" reads products from the site and offers from KeyCRM, then saves a local "SKU > KeyCRM offer id" mapping
- "sync:stocks" reads stock from KeyCRM and updates the matching site offers
- "sync:orders" sends new or updated site orders to KeyCRM
- "test", "build", and "lint" are the usual project checks.

## Stock Webhook

For KeyCRM stock webhooks, the service needs to be exposed through ngrok or a real server:

```text
POST https://<domain>/webhooks/keycrm/stocks?secret=<WEBHOOK_SECRET>
```

Expected payload:

```json
[
  { "offer_id": 130827, "sku": "PROFESSIONAL-010-01", "in_stock": 16, "in_reserve": 3 }
]
```

The site receives the sellable quantity, not the raw stock. I calculate it as:

```text
in_stock - in_reserve
```

If the reserve is higher than the stock, the site receives `0`, never a negative number.

## Product Matching

SKU is the only source of truth for matching products and variants.

On the site, a product is stored as a product group with offers inside it. In this integration, site offers are treated as product variants. For every site offer, I take its SKU and look for the same SKU in KeyCRM.

If a SKU is missing in KeyCRM, the service does not guess or pick a similar product. It reports that SKU as `missingInKeycrm`, because a wrong product match would be worse than no match.

## Stock Sync

KeyCRM is treated as the source of truth for stock.

The flow is:

1. Read stock from KeyCRM.
2. Find the matching site offer by SKU.
3. Update the stock row for the configured site warehouse.
4. Keep stock rows for other warehouses untouched.
5. Update the site offer availability flag.

The site endpoints used for this are:

```text
GET   /inventory/admin/inventory?q=<sku>
PATCH /catalog/admin/catalog/offers/{offerId}/stocks
PATCH /catalog/admin/catalog/offers/{offerId}/availability
```

I did not run write operations against real data during local verification, because those requests change inventory on the site.

## Order Sync

Site orders are sent to KeyCRM with `source_uuid` equal to the site order id. This is the main idempotency key.

The service also stores a local mapping:

```text
siteOrderId > keycrmOrderId
```

If the same order is processed again, the service updates the existing KeyCRM order instead of creating a duplicate. The update includes status, delivery details, comments, and a short payment snapshot.

The order sync is intentionally defensive:

- it checks the local state first;
- then it checks KeyCRM by `source_uuid`;
- after creating an order in KeyCRM, it saves the KeyCRM id immediately;
- if a follow-up step fails, the next run updates the already-created order instead of creating a new one.

## State And Recovery

The local state file is small, but it is important. It stores product mappings, order mappings, failed order ids, and the last order sync cursor.

I made the state handling safer in four ways:

- state writes are protected by a lock file, so two local processes cannot overwrite each other;
- writes are atomic: the service writes a temp file first, then replaces the state file;
- before replacing the state file, the previous version is copied to a `.bak` file;
- order/product sync events are written to a JSONL journal next to the state file.

The generated files look like this:

```text
data/integration-state.json
data/integration-state.json.bak
data/integration-state.json.journal.jsonl
```

If the state file is ever corrupted, the service preserves the bad file as `.corrupt-<timestamp>` and falls back to the backup if it can.

Failed orders are not only stored as ids. They are retried as real work: if an old failed order is no longer returned by the fresh date-based order list, the service loads it directly by id and processes it again.

## Reliability And Safety

I added the boring but important parts too:

- secrets are read from `.env`;
- `.env` is ignored by git;
- tokens are redacted from logs;
- KeyCRM requests are rate-limited below 60 requests per minute;
- temporary API errors are retried;
- failed orders are kept for a later retry;
- duplicate orders are avoided with `source_uuid` and local state;
- state has locking, atomic writes, backup, and a journal;
- write operations should only be run on approved test data.

## Final Acceptance Notes

From the code side, the integration is ready.

For a full end-to-end acceptance test, the remaining steps are:

- align the KeyCRM catalog with the site catalog by SKU;
- confirm the correct `SITE_WAREHOUSE_ID`;
- choose a test product or test order;
- approve running real `PATCH`/`POST` requests.

After that, the full path can be checked safely:

```text
KeyCRM stock > site stock
site order > KeyCRM order
repeat run > no duplicate order
```
