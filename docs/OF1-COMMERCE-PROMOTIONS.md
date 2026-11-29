# Contextual OF1 Commerce promotions

OF1 remains the generator. Target does not choose, inject or deliver these promotions.
The existing product-first router, adventure generator, conversation history, gear
recommendations and Sherpa handoffs are unchanged.

## Authoring and rollout

Keep the existing OF1 block configuration. Add this optional two-cell row:

| OF1 | |
| --- | --- |
| commerce-promotions | contextual |

The row enables one deterministic `of1-promotions` panel per generated response.
Without it, the page makes no contextual promotion requests and renders as before.
Queries and generated catalog/adventure identities are captured per turn. No
campaign landing page, authored promotion ID or query-to-promotion mapping is required.

**Deploy the backend and additive Mesh SDL before enabling the row on `/of1`.**
Both `wkndPromotionKits` and `wkndOf1Promotions` are separate backend dependencies.
The local opt-in test content is [of1-promotions](../drafts/of1-promotions.plain.html).
It is not a published campaign destination.

## Discovery and Commerce authority

`wkndOf1Promotions` receives a query, recent history, generated adventure slugs,
product SKUs and an optional existing cart ID. It uses Content AI vector retrieval
of published product pages and adventures, resolved against the actual catalog, to
find a relevant active promotion. It returns at most one permitted result, not the
nearest unrelated deal.
Queries and history entries accept up to 500 characters. Content AI's 300-character
search budget prioritizes the current query; generated product/adventure identities
are separate bounded signals.
Known price ceilings reuse the existing product discovery budget parser; incompatible
promotion products are suppressed rather than weakening the original OF1 budget.
The returned `max_price` also prevents adding a configurable child whose current
price exceeds the ceiling, even if its parent minimum was within budget.

Commerce owns promotion dates, enabled state, audience restrictions, prices,
inventory, exact bundle components and quantities. Discovery does not create carts,
qualify audiences, issue entitlements, claim offers or apply coupons. Existing
Commerce eligibility infrastructure is preserved; OF1 does not introduce Target
decision requests. A valid no-match response omits the panel; dependency failures
show an explicit optional-panel error without replacing the generated experience.

## Shopping behavior

- **SKU groups:** configurable products require complete, in-stock variant choices.
  Add all adds one of each selected product. It does not imply a buy-all discount
  requirement or promise savings.
- **True bundles:** exact approved component quantities and a current AUD savings
  quote come from Commerce. A fresh cart read computes remaining quantities, and a
  fresh discovery read validates the same promotion revision, components and savings
  before addition. No substitution of approved variants is inferred.
- Only an explicit button click adds products, using the existing cart SDK.
  The cart remains the final discount authority. Expired quotes disable shopping
  controls until the shopper checks offers again.
- Failed or partial additions disable further actions pending cart review.
  There is no automatic write retry. Refresh is disabled while an addition is pending.

The shared [Product Kit renderer](../blocks/product-kit/product-kit.js) retains its
existing authoring modes. Bundle quantities are an opt-in rendering capability.
Recommendation events reuse the existing shop analytics contract and carry a
promotion ID, never the visitor's query or conversation text.

## Verification

### Live testing

Open `/of1?q=Plan%20a%20climbing%20weekend` on the same storefront origin where
you normally sign in and maintain your cart. This is an example, not a configured
query-to-promotion mapping. Ordinary generated content and gear recommendations
must remain visible whether a promotion qualifies or not.

Commerce initialization waits for an existing shopper session to finish restoring
before setting authentication headers or loading the auth and cart drop-ins.
This prevents the first offer request from using an owned cart anonymously.

An audience-restricted promotion additionally requires a signed-in shopper with
an existing owned active cart and trusted Commerce audience qualification.
Contextual retrieval must overlap at least two approved components sufficiently;
the closest unrelated product is not enough. Neither a search query nor a
`wkndPromotionKits` result proves audience membership. An expired public bundle
also cannot be used to demonstrate an active offer.

Inspect the normal `wkndOf1Promotions` request and optional panel without adding
products. An empty result can mean no trusted qualification or insufficient
contextual overlap; the current query does not distinguish those reasons.
Do not claim a positive live demonstration from anonymous no-match or fixture
tests, and do not invoke planner quotation merely to diagnose qualification:
that operation can persist cart-pricing state.

### Isolated regression tests

Browser checks replay generated responses with the real page decoration, pinned
cart SDK and an isolated Commerce store. They must cover old opt-out behavior,
adventure/product responses, follow-ups, duplicate suppression, variants, bundle
quantities, no-match/error behavior and uncertain additions without live cart writes.
The integrated case seeds a public promotion in that isolated store and invokes the
actual resolver with production-shaped Content AI PDP hits, then selects real
catalog variants and adds them through the pinned cart SDK.
Validate responsive layouts at 375, 768 and 1280 pixels.

Run the focused browser checks with the matching backend checkout:

```sh
WKND_COMMERCE_TEST_ROOT=/path/to/wknd-commerce \
  node --test tools/tests/of1-promotions-browser.test.mjs tools/tests/product-set-browser.test.mjs
npm run lint
npm run dry:analysis -- --base=origin/main
```

No backend path means the integration suites skip; a skipped run is not validation.
