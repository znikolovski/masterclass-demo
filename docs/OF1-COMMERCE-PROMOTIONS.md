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
The storefront now requires the additive `merchandising: true` argument. Deploy
that backend/SDL change before the updated panel; the existing query default
continues to return eligible offers for older callers.
The local opt-in test content is [of1-promotions](../drafts/of1-promotions.plain.html).
It is not a published campaign destination.

## Discovery and Commerce authority

`wkndOf1Promotions` receives a query, recent history, generated adventure slugs
and product SKUs. The panel requests `merchandising: true` without a cart ID.
It uses Content AI vector retrieval
of published product pages and adventures, resolved against the actual catalog, to
rank active promotion compositions and return the nearest meaningfully relevant
kit. The full composition is returned, including components that did not themselves
appear in the top search hits. An unrelated query still returns no kit.
Queries and history entries accept up to 500 characters. Content AI's 300-character
search budget prioritizes the current query; generated product/adventure identities
are separate bounded signals.
Known price ceilings reuse the existing product discovery budget parser; incompatible
whole kits are suppressed if a required product is unavailable or incompatible
with the budget, rather than dropping components or weakening the original OF1 budget.
The returned `max_price` also prevents adding a configurable child whose current
price exceeds the ceiling, even if its parent minimum was within budget.

Commerce owns promotion dates, enabled state, audience restrictions, prices,
inventory, exact bundle components and quantities. Kit discovery honors dates,
enabled state, stock and budgets, but does not require audience membership, a
cart minimum or an eligible discount quote. It returns current product prices,
not savings or quote expiry. Discovery does not create carts,
qualify audiences, issue entitlements, claim offers or apply coupons. Existing
Commerce eligibility infrastructure is preserved; OF1 does not introduce Target
decision requests. Audience and cart qualification still govern actual discounts,
not whether products can be merchandised. A valid no-match response omits the panel; dependency failures
show an explicit optional-panel error without replacing the generated experience.

## Shopping behavior

- **SKU groups:** configurable products require complete, in-stock variant choices.
  Add all adds one of every selected kit product. It does not imply a buy-all discount
  requirement or promise savings.
- **True bundles:** exact component SKUs and quantities come from Commerce.
  Add all adds one full kit, including its required quantities, without removing
  or replacing existing cart items. No substitution of approved variants is inferred.
- A fresh cart read and a fresh discovery read validate the current promotion
  revision, composition and budget before addition. Discount qualification is not
  a shopping gate.
- Only an explicit button click adds products, using the existing cart SDK.
  Auth/cart initialization is deferred until shopping; it does not block discovery.
  The cart remains the final discount authority. A changed or unavailable kit
  requires refresh before addition.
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
must remain visible whether a matching kit exists or not.

Test signed out as well as signed in: an active audience-restricted kit can be
displayed at current product prices without qualifying for its discount.
A sufficiently relevant published product/adventure hit grounds the kit ranking;
the remaining approved components are included, not silently omitted. An expired
promotion is not a discovery candidate.

Inspect the normal `wkndOf1Promotions` request and optional panel without adding
products. The request must include `merchandising: true` and no cart ID. A matching
kit shows its name, full products, option selectors and Add all to cart, with no
guaranteed savings claim. An empty result means no relevant available active kit
within the budget, not failed audience qualification.
Do not claim a positive live demonstration from fixture tests, and do not invoke
planner quotation merely to diagnose discount eligibility:
that operation can persist cart-pricing state.

### Isolated regression tests

Browser checks replay generated responses with the real page decoration, pinned
cart SDK and an isolated Commerce store. They must cover old opt-out behavior,
adventure/product responses, follow-ups, duplicate suppression, variants, bundle
quantities, no-match/error behavior and uncertain additions without live cart writes.
The integrated case seeds an audience-restricted, minimum-qualified promotion
in that isolated store and invokes the actual resolver anonymously with
production-shaped Content AI PDP hits. It verifies the full kit appears, selects
real catalog variants and adds them through the pinned cart SDK without a
qualification gate or discount promise.
Validate responsive layouts at 375, 768 and 1280 pixels.

Run the focused browser checks with the matching backend checkout:

```sh
WKND_COMMERCE_TEST_ROOT=/path/to/wknd-commerce \
  node --test tools/tests/of1-promotions-browser.test.mjs tools/tests/product-set-browser.test.mjs
npm run lint
npm run dry:analysis -- --base=origin/main
```

No backend path means the integration suites skip; a skipped run is not validation.
