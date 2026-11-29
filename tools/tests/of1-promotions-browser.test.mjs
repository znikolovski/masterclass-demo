/* eslint-disable import/no-extraneous-dependencies -- Existing browser tooling. */
/* eslint-disable no-await-in-loop, no-restricted-syntax -- Sequential browser scenarios. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { chromium } from 'playwright';

const root = new URL('../../', import.meta.url);
const backendRoot = process.env.WKND_COMMERCE_TEST_ROOT;
const fields = `__typename sku name urlKey inStock images(roles:["thumbnail"]){url label}
  ...on SimpleProductView{price{final{amount{value currency}}}}
  ...on ComplexProductView{
    priceRange{minimum{final{amount{value currency}}} maximum{final{amount{value currency}}}}
    options{id title values{id title ...on ProductViewOptionValueSwatch{inStock}}}
  }`;

test('Contextual OF1: real SDK decoration, cart SDK and isolated Commerce', {
  timeout: 180000,
  skip: !backendRoot && 'Set WKND_COMMERCE_TEST_ROOT.',
}, async (t) => {
  const backend = createRequire(path.join(backendRoot, 'package.json'));
  const { createMemoryStore } = backend('./lib/store');
  const { importCatalog } = backend('./lib/importer');
  const { migrateLegacyPromotions } = backend('./lib/promotions');
  const { runGraphQL } = backend('./lib/graphql-server');
  const store = createMemoryStore();
  await importCatalog(store, backend('./data/catalog.json'), { replace: true });
  await migrateLegacyPromotions(store);
  const draft = await readFile(new URL('drafts/of1-promotions.plain.html', root), 'utf8');
  const head = await readFile(new URL('head.html', root), 'utf8');
  const importMap = head.match(/<script[^>]*type="importmap"[^>]*>([\s\S]*?)<\/script>/)?.[1];
  assert(importMap, 'Use the real pinned drop-in import map and cart transport.');
  const calls = [];
  let mode = 'group';
  let additionMode = 'normal';
  let gate;
  let release;
  let revision = 1;
  let semanticDependencies;
  const products = async (skus) => (await runGraphQL({
    query: `query { products(skus:${JSON.stringify(skus)}) { ${fields} } }`,
  }, { store })).body.data.products;
  const commerce = async (payload) => {
    calls.push(payload);
    if (payload.query.includes('wkndOf1Promotions(')) {
      if (gate) await gate;
      if (mode === 'resolver') return (await runGraphQL(payload, semanticDependencies)).body;
      if (mode === 'error') return { errors: [{ message: 'Semantic discovery unavailable' }] };
      if (mode === 'none') return { data: { wkndOf1Promotions: [] } };
      const bundle = mode === 'bundle';
      const skus = bundle ? ['WKND-HYD-002', 'WKND-LGT-001']
        : ['WKND-PNT-002', mode === 'budget' ? 'WKND-HYD-002' : 'WKND-TRV-007'];
      const views = await products(skus);
      const cart = payload.variables.cart
        ? await store.collection('carts').findOne({ id: payload.variables.cart }) : null;
      return {
        data: {
          wkndOf1Promotions: [{
            promotion_id: `prm_${'a'.repeat(32)}`,
            revision,
            name: 'Contextual kit',
            kind: bundle ? 'BUNDLE' : 'SKU_GROUP',
            max_price: mode === 'budget' ? 130 : null,
            saving: null,
            quote_expires_at: null,
            products: views.map((product, index) => ({
              sku: product.sku,
              quantity: bundle && index === 0 ? 3 : 1,
              cart_quantity: (cart?.items || []).filter((item) => (
                item.sku === product.sku || item.parentSku === product.sku
              )).reduce((total, item) => total + item.quantity, 0),
              product,
            })),
          }],
        },
      };
    }
    if (payload.query.includes('addProductsToCart(') && additionMode === 'partial') {
      payload.variables.cartItems = payload.variables.cartItems.slice(0, 1);
    }
    if (payload.query.includes('refineProduct(') && mode === 'budget') {
      const result = (await runGraphQL(payload, { store })).body;
      const product = result.data?.refineProduct;
      const { __typename: productType } = product || {};
      if (productType === 'SimpleProductView') product.price.final.amount.value = 150;
      return result;
    }
    return (await runGraphQL(payload, { store })).body;
  };
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/of1') {
        const content = url.searchParams.get('opt') === 'off'
          ? draft.replace('<div><div>commerce-promotions</div><div>contextual</div></div>', '')
          : draft;
        response.setHeader('Content-Type', 'text/html');
        response.end(`<!doctype html><html><head>
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <meta name="domain" content="main--masterclass-demo--znikolovski">
          <meta name="analytics" content="off"><meta name="personalization" content="off">
          <link rel="stylesheet" href="/styles/brand.css">
          <link rel="stylesheet" href="/styles/styles.css">
          <script type="importmap">${importMap}</script>
          <script type="module" src="/scripts/scripts.js"></script>
          </head><body><header></header><main>${content}</main><footer></footer></body></html>`);
        return;
      }
      if (url.pathname === '/scripts/initializers/index.js' && !url.searchParams.has('actual')) {
        response.setHeader('Content-Type', 'text/javascript');
        response.end(`import initialize from './index.js?actual';
          import { events } from '@dropins/tools/event-bus.js';
          export default async function () {
            await initialize();
            events.emit('cart/authenticated', true);
          }`);
        return;
      }
      const file = new URL(`.${url.pathname}`, root);
      assert(file.href.startsWith(root.href));
      response.setHeader('Content-Type', url.pathname.endsWith('.css') ? 'text/css' : 'text/javascript');
      response.end(await readFile(file));
    } catch (error) {
      response.writeHead(error.code === 'ENOENT' ? 404 : 500).end();
      if (error.code !== 'ENOENT') console.error(error);
    }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const browser = await chromium.launch();
  const origin = `http://127.0.0.1:${server.address().port}`;
  const errors = [];
  const writes = () => calls.filter((call) => call.query.includes('addProductsToCart('));
  const discoveries = () => calls.filter((call) => call.query.includes('wkndOf1Promotions('));
  let page;
  const open = async (query = 'Plan a climbing weekend', opt = 'on', cartId = '') => {
    if (page) await page.close();
    page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
    page.setDefaultTimeout(10000);
    if (cartId) {
      await page.context().addCookies([{ name: 'DROPIN__CART__CART-ID', value: cartId, url: origin }]);
    }
    page.on('pageerror', (error) => errors.push(error.message));
    await page.route('**/graphql*', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const payload = request.method() === 'GET'
        ? { query: url.searchParams.get('query'), variables: JSON.parse(url.searchParams.get('variables') || '{}') }
        : request.postDataJSON();
      await route.fulfill({ contentType: 'application/json', body: JSON.stringify(await commerce(payload)) });
    });
    await page.route('**/api/generate*', (route) => {
      const turnQuery = route.request().postDataJSON().query;
      const product = turnQuery.includes('jacket');
      const html = product
        ? '<div class="product-comparison"><div><div>skus</div><div>WKND-JKT-001,WKND-JKT-003</div></div></div>'
        : '<div class="cards"><div><div><h3>Climbing field notes</h3></div><div><p>Published adventure</p><p><a href="/blog/patagonia-trek">Read the guide</a></p></div></div></div>';
      const events = [
        {
          type: 'section', format: 'html', index: 0, html,
        },
        { type: 'suggestions', suggestions: [{ label: 'Compare jackets', query: 'Compare jackets' }] },
        { type: 'done', template: product ? 'product-product' : 'recommendation', title: turnQuery },
      ];
      return route.fulfill({
        contentType: 'application/x-ndjson', body: `${events.map((event) => JSON.stringify(event)).join('\n')}\n`,
      });
    });
    await page.route('https://cdn1.adoberesources.net/alloy/**', (route) => route.fulfill({
      contentType: 'text/javascript',
      body: 'const q=window.alloy.q; const run=([resolve])=>resolve({}); q.push=run; q.forEach(run);',
    }));
    await page.goto(`${origin}/of1?q=${encodeURIComponent(query)}&opt=${opt}`);
    return page.locator('.of1-promotions');
  };
  try {
    await t.test('opt-out preserves generated adventure and gear without promotion reads', async () => {
      await open('Plan a climbing weekend', 'off');
      await page.locator('.generated-section .cards').first().waitFor();
      await page.locator('.generated-section .product-recommendations').first().waitFor();
      assert.equal(await page.locator('.of1-promotions').count(), 0);
      assert.equal(discoveries().length, 0);
      assert.equal(writes().length, 0);
    });
    await t.test('discovery stays independent; variants add through first cart authentication without replacing the kit', async () => {
      gate = new Promise((resolve) => { release = resolve; });
      const panel = await open();
      await page.locator('.generated-section .cards').first().waitFor();
      await panel.waitFor({ state: 'attached' });
      assert.equal(writes().length, 0);
      release();
      gate = null;
      await panel.locator('.product-kit__product').first().waitFor();
      assert.equal(await panel.count(), 1);
      assert.equal(await panel.locator('.product-kit__product').count(), 2);
      assert(await panel.getByRole('button', { name: 'Add all to cart', exact: true }).isDisabled());
      assert.equal(discoveries().at(-1).variables.query, 'Plan a climbing weekend');
      assert(discoveries().at(-1).query.includes('merchandising:true'));
      assert(!Object.hasOwn(discoveries().at(-1).variables, 'cart'));
      assert(discoveries().at(-1).variables.adventures.includes('patagonia-trek'));
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await panel.scrollIntoViewIfNeeded();
        assert(!await page.evaluate(() => (
          document.documentElement.scrollWidth > window.innerWidth + 1
        )));
        if (process.env.OF1_SCREENSHOTS) {
          await panel.screenshot({ path: path.join(process.env.OF1_SCREENSHOTS, `of1-promotions-${width}.png`) });
        }
      }
      const selects = panel.locator('select');
      for (let i = 0; i < await selects.count(); i += 1) {
        const select = selects.nth(i);
        const labels = await select.locator('option').allTextContents();
        await select.selectOption({ label: labels.includes('Basalt Black') ? 'Basalt Black' : 'M' });
        await page.waitForFunction(() => [...document.querySelectorAll('.of1-promotions select')]
          .every((control) => !control.disabled));
      }
      await panel.getByRole('button', { name: 'Add all to cart', exact: true }).click();
      await panel.getByText('Your selected products were added.', { exact: false }).waitFor();
      assert.equal(writes().length, 1);
      assert(writes()[0].variables.cartItems.some((item) => item.sku === 'WKND-PNT-002-BASA-M'));
    });
    await t.test('product follow-up preserves comparison and its own context; no-match hides only enrichment', async () => {
      mode = 'none';
      const input = page.locator('.suggestion-input').last();
      await input.fill('Compare jackets');
      await input.press('Enter');
      await page.locator('.generated-section .product-comparison__card').first().waitFor();
      await page.waitForFunction(() => [...document.querySelectorAll('.of1-promotions')]
        .some((block) => block.closest('.section').hidden));
      assert.equal(discoveries().at(-1).variables.query, 'Compare jackets');
      assert(discoveries().at(-1).variables.history.includes('Plan a climbing weekend'));
      assert.equal(await page.locator('.product-comparison__card').count(), 2);
      assert.equal(await page.locator('.of1-promotions .product-kit__kit').count(), 1);
    });
    await t.test('dependency failure is explicit without replacing the generated result', async () => {
      mode = 'error';
      const panel = await open();
      await panel.getByRole('alert').waitFor();
      const message = await panel.textContent();
      assert(message.includes('Semantic discovery unavailable'), message);
      assert.equal(await page.locator('.generated-section .cards').count(), 1);
    });
    await t.test('a configurable child above the server-provided ceiling cannot be added', async () => {
      mode = 'budget';
      const panel = await open();
      await panel.locator('.product-kit__product').first().waitFor();
      const selects = panel.locator('select');
      for (let i = 0; i < await selects.count(); i += 1) {
        const select = selects.nth(i);
        const value = await select.locator('option:not([value=""]):not([disabled])').first().getAttribute('value');
        await select.selectOption(value);
        await page.waitForFunction(() => [...document.querySelectorAll('.of1-promotions select')]
          .every((control) => !control.disabled));
      }
      await panel.getByText('This selection exceeds your budget.', { exact: false }).waitFor();
      assert(await panel.getByRole('button', { name: 'Add all to cart', exact: true }).isDisabled());
    });
    await t.test('Add all adds one full bundle, retaining existing cart items', async () => {
      mode = 'bundle';
      const cart = await backend('./lib/cart').createCart(store);
      await store.collection('carts').updateOne({ id: cart.id }, {
        $set: { items: [{ uid: 'bottle', sku: 'WKND-HYD-002', quantity: 1 }] },
      });
      const panel = await open('Plan a climbing weekend', 'on', cart.id);
      await panel.locator('.product-kit__product').first().waitFor();
      assert((await panel.textContent()).includes('3 included in this kit.'));
      const before = calls.length;
      await panel.getByRole('button', { name: 'Add all to cart', exact: true }).click();
      await panel.getByText('Your selected products were added.', { exact: false }).waitFor();
      assert(calls.slice(before).some((call) => call.query.includes('cart(')), 'Read the actual cart before adding.');
      assert.equal(writes().at(-1).variables.cartItems.find((item) => item.sku === 'WKND-HYD-002').quantity, 3);
      assert.equal((await store.collection('carts').findOne({ id: cart.id })).items
        .filter((item) => item.sku === 'WKND-HYD-002').reduce((sum, item) => sum + item.quantity, 0), 4);
    });
    await t.test('bundle discovery has no discount quote or savings promise', async () => {
      mode = 'bundle';
      const panel = await open();
      await panel.locator('.product-kit__product').first().waitFor();
      assert(!(await panel.textContent()).includes('save $'));
      assert(await panel.getByRole('button', { name: 'Add all to cart', exact: true }).isEnabled());
      assert(await panel.getByRole('button', { name: 'Refresh kit' }).isEnabled());
    });
    await t.test('true bundle adds authoritative quantities, then requires cart review after partial write', async () => {
      mode = 'bundle';
      additionMode = 'partial';
      const panel = await open();
      await panel.locator('.product-kit__product').first().waitFor();
      const count = writes().length;
      await panel.getByRole('button', { name: 'Add all to cart', exact: true }).click();
      await panel.getByRole('alert').waitFor();
      assert.equal(writes().length, count + 1);
      assert.equal(writes().at(-1).variables.cartItems[0].quantity, 3);
      assert(await panel.getByRole('button', { name: 'Refresh kit' }).isDisabled());
      assert(await panel.getByRole('button', { name: 'Add all to cart', exact: true }).isDisabled());
    });
    await t.test('changed promotion revision prevents any addition', async () => {
      additionMode = 'normal';
      const panel = await open();
      await panel.locator('.product-kit__product').first().waitFor();
      revision += 1;
      const count = writes().length;
      await panel.getByRole('button', { name: 'Add all to cart', exact: true }).click();
      await panel.getByRole('alert').waitFor();
      assert.equal(writes().length, count);
      assert((await panel.textContent()).includes('kit changed'));
    });
    await t.test('actual resolver surfaces the complete unqualified kit and adds variants through the cart SDK', async () => {
      const { loadCatalog } = backend('./lib/catalog');
      const { createPromotionService } = backend('./lib/promotions');
      const catalog = await loadCatalog(store, { fresh: true });
      const service = createPromotionService({ store, loadCatalog: async () => catalog });
      const targetProducts = ['crag-climbing-pants', 'crag-pack-30l', 'windline-softshell']
        .map((key) => catalog.byUrlKey.get(key));
      assert(targetProducts.every(Boolean), 'Use verified catalog PDPs.');
      const created = await service.createPromotion({
        actor: { kind: 'ims-operator', subject: 'browser-fixture', orgId: 'OFFLINE@AdobeOrg' },
        correlationId: randomUUID(),
      }, {
        idempotencyKey: randomUUID(),
        promotion: {
          name: 'Browser climbing group',
          enabled: true,
          mode: 'automatic',
          discount: { kind: 'percentage', basisPoints: 2000 },
          target: { kind: 'skus', values: targetProducts.map((product) => product.sku) },
          audienceRestriction: null,
        },
      });
      assert(created.ok, JSON.stringify(created));
      await store.collection('promotions').updateOne({ name: 'Browser climbing group' }, {
        $set: {
          minimumMerchandiseMinor: 1000000,
          audienceRestriction: { environment: 'production', key: 'climbing-planner', version: 1 },
        },
      });
      const hits = [
        ['crag-climbing-pants', 0.724], ['crag-pack-30l', 0.714],
        ['crag-belay-gloves', 0.705], ['summit-belay-parka', 0.702],
      ].map(([key, score]) => {
        const product = catalog.byUrlKey.get(key);
        assert(product, `Missing published PDP ${key}`);
        return { path: `/shop/products/${product.urlKey}`, title: product.name, score };
      });
      const searches = [];
      semanticDependencies = {
        store,
        namespace: '28538-wkndcommerce-stage',
        contentSearchFetchImpl: async (_url, options) => {
          searches.push(JSON.parse(options.body));
          return new Response(JSON.stringify({ results: hits, totalResults: 20 }));
        },
      };
      mode = 'resolver';
      const panel = await open();
      await panel.locator('.product-kit__product').first().waitFor();
      assert.equal(await panel.locator('.product-kit__product').count(), 3);
      assert.deepEqual(await panel.locator('.product-kit__product').evaluateAll((cards) => (
        cards.map((card) => card.dataset.sku).sort()
      )), targetProducts.map((product) => product.sku).sort());
      assert(searches.length > 0);
      assert(searches[0].query.text.includes('Plan a climbing weekend'));
      for (const width of [375, 768, 1280]) {
        await page.setViewportSize({ width, height: 900 });
        await panel.scrollIntoViewIfNeeded();
        assert(!await page.evaluate(() => (
          document.documentElement.scrollWidth > window.innerWidth + 1
        )));
        if (process.env.OF1_SCREENSHOTS) {
          await panel.screenshot({
            path: path.join(process.env.OF1_SCREENSHOTS, `of1-kit-discovery-actual-${width}.png`),
          });
        }
      }
      const selects = panel.locator('select');
      for (let i = 0; i < await selects.count(); i += 1) {
        const select = selects.nth(i);
        const value = await select.locator('option:not([value=""]):not([disabled])').first().getAttribute('value');
        await select.selectOption(value);
        await page.waitForFunction(() => [...document.querySelectorAll('.of1-promotions select')]
          .every((control) => !control.disabled));
      }
      const count = writes().length;
      await panel.getByRole('button', { name: 'Add all to cart', exact: true }).click();
      await panel.getByText('Your selected products were added.', { exact: false }).waitFor();
      assert.equal(writes().length, count + 1);
      const selections = writes().at(-1).variables.cartItems;
      assert.equal(selections.length, 3);
      assert(selections.some((item) => item.sku.startsWith('WKND-PNT-002-')));
      assert(selections.every((item) => item.quantity === 1 && item.sku !== 'WKND-PNT-002'));
      assert(searches.length >= 2, 'Actual resolver revalidates kit composition, not discount eligibility.');
      await open('Plan a climbing weekend with gear under $100');
      await page.waitForFunction(() => {
        const block = document.querySelector('.of1-promotions');
        return block && (block.closest('.section').hidden
          || block.querySelector('.product-kit__kit, [role="alert"]'));
      });
      assert(
        await page.locator('.of1-promotions').evaluate((block) => block.closest('.section').hidden),
        JSON.stringify({
          request: discoveries().at(-1).variables,
          panel: await page.locator('.of1-promotions').textContent(),
        }),
      );
      assert.equal(await page.locator('.generated-section .cards').count(), 1);
      assert.equal(writes().length, count + 1);
    });
    assert.deepEqual(errors, []);
  } finally {
    if (release) release();
    await browser.close();
    await new Promise((resolve) => { server.close(resolve); });
  }
});
