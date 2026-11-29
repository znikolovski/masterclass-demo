import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
// eslint-disable-next-line import/no-extraneous-dependencies -- Existing browser tooling.
import { chromium } from 'playwright';

const root = new URL('../../', import.meta.url);

test('Content AI search: independent editorial, gear and grounded summary results', { timeout: 60000 }, async (t) => {
  const requests = [];
  const releaseSlow = [];
  let mode = 'normal';
  const server = createServer(async (request, response) => {
    try {
      const { pathname, searchParams } = new URL(request.url, 'http://localhost');
      if (pathname === '/') {
        response.setHeader('Content-Type', 'text/html');
        response.end(`<!doctype html><html><head>
          <meta name="viewport" content="width=device-width,initial-scale=1">
          <meta name="analytics" content="off">
          <link rel="stylesheet" href="/styles/brand.css">
          <link rel="stylesheet" href="/styles/styles.css">
          <script>window.hlx = { codeBasePath: '' };</script>
          </head><body class="appear"><main></main>
          <script type="module">
            import { openSearch } from '/blocks/search/search.js';
            await openSearch();
          </script></body></html>`);
        return;
      }
      if (pathname === '/favicon.ico') { response.writeHead(204).end(); return; }
      if (pathname === '/scripts/commerce-config.js') {
        response.setHeader('Content-Type', 'text/javascript');
        response.end(`export const CONTENT_AI_BASE = '/content-ai';
          export const MESH_ENDPOINT = location.origin + '/mesh';
          export const SHOP_PATHS = { search: '/shop/search', product: (key) => '/shop/products/' + key };`);
        return;
      }
      if (pathname === '/scripts/dm-image.js') {
        response.setHeader('Content-Type', 'text/javascript');
        response.end('export const dmRendition = (url) => url;');
        return;
      }
      if (pathname.startsWith('/content-ai/') || pathname === '/mesh') {
        let body = '';
        // eslint-disable-next-line no-restricted-syntax -- Node HTTP request stream.
        for await (const chunk of request) body += chunk;
        const input = pathname === '/mesh'
          ? { query: searchParams.get('query'), variables: JSON.parse(searchParams.get('variables') || '{}') }
          : JSON.parse(body);
        requests.push({ pathname, input });
        const phrase = typeof input.query === 'object' ? input.query.text : input.variables?.phrase || input.query;
        if (phrase === 'old intent' && pathname.startsWith('/content-ai/')) {
          await new Promise((resolve) => { releaseSlow.push(resolve); });
        }
        const slug = String(phrase).toLowerCase().replace(/[^a-z0-9]+/g, '-');
        const hit = { path: `/blog/${slug}`, title: `Editorial: ${phrase}`, description: 'Published field notes.' };
        const product = {
          sku: 'TEST-GEAR',
          name: `Gear: ${phrase}`,
          urlKey: slug,
          images: [],
          price: { final: { amount: { value: 50, currency: 'USD' } } },
        };
        response.setHeader('Content-Type', 'application/json');
        if (pathname.endsWith('/gensearch') && mode === 'summary-error') {
          response.writeHead(503).end(JSON.stringify({ error: 'Provider unavailable' }));
        } else if (pathname.endsWith('/gensearch')) {
          response.end(JSON.stringify({
            grounded: mode !== 'no-match',
            answer: mode === 'no-match' ? 'No relevant information found.' : `WKND summary: ${phrase}`,
            hits: mode === 'no-match' ? [] : [hit],
          }));
        } else if (pathname.endsWith('/search')) {
          response.end(JSON.stringify({ results: mode === 'no-match' ? [] : [hit] }));
        } else {
          response.end(JSON.stringify({
            data: input.query.includes('WkndTrendingGear')
              ? { recommendationsByUnitIds: { results: [] } }
              : { productSearch: { total_count: mode === 'no-match' ? 0 : 1, items: mode === 'no-match' ? [] : [{ productView: product }] } },
          }));
        }
        return;
      }
      const file = new URL(`.${pathname}`, root);
      assert.ok(file.href.startsWith(root.href));
      response.setHeader('Content-Type', pathname.endsWith('.css') ? 'text/css' : 'text/javascript');
      response.end(await readFile(file));
    } catch (error) {
      response.writeHead(500).end();
      // eslint-disable-next-line no-console -- Surface fixture server errors.
      console.error(error);
    }
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  const browser = await chromium.launch();
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' && !message.text().includes('503')) errors.push(message.text());
  });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const input = page.locator('.search-input');
  try {
    await page.goto(origin);
    await t.test('generic queries retain editorial links, gear and cited summaries across viewports', async () => {
      /* eslint-disable no-await-in-loop -- Sequential viewport and query validation. */
      // eslint-disable-next-line no-restricted-syntax -- Sequential viewport and query changes.
      for (const [width, phrase] of [[375, 'rock climbing'], [768, 'kayaking'], [1200, 'Patagonia trek']]) {
        await page.setViewportSize({ width, height: 900 });
        await input.fill(phrase);
        await page.getByText(`WKND summary: ${phrase}`, { exact: true }).waitFor();
        await page.getByText(`Editorial: ${phrase}`, { exact: true }).first().waitFor();
        await page.getByText(`Gear: ${phrase}`, { exact: true }).waitFor();
        assert.equal(await page.locator('.search-summary-sources a').count(), 1);
        assert.equal(await page.locator('.search-pages a[href^="/blog/"]').count(), 1);
        const search = requests.find((r) => r.pathname.endsWith('/search') && r.input.query.text === phrase);
        assert.equal(search.input.scope, 'editorial');
        assert.equal(search.input.query.type, 'vector');
        assert.ok(requests.some((r) => r.pathname.endsWith('/gensearch') && r.input.query === phrase));
        assert.ok(requests.some((r) => r.pathname === '/mesh' && r.input.variables?.phrase === phrase));
        assert.equal(await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        ), false);
        if (process.env.WKND_BROWSER_SCREENSHOTS) {
          await page.screenshot({ path: path.join(process.env.WKND_BROWSER_SCREENSHOTS, `search-mixed-${width}.png`) });
        }
      }
      /* eslint-enable no-await-in-loop */
    });
    await t.test('summary failures retain useful results and support retry', async () => {
      mode = 'summary-error';
      await input.fill('cycling trip');
      await page.getByText(/The AI summary is unavailable/).waitFor();
      await page.getByText('Gear: cycling trip', { exact: true }).waitFor();
      await page.locator('.search-pages').getByText('Editorial: cycling trip', { exact: true }).waitFor();
      mode = 'normal';
      await page.locator('.search-summary').getByRole('button', { name: 'Try again' }).click();
      await page.getByText('WKND summary: cycling trip', { exact: true }).waitFor();
    });
    await t.test('valid no-match responses do not invent summaries', async () => {
      mode = 'no-match';
      await input.fill('no matching content');
      await page.getByText(/No pages match/).waitFor();
      await page.waitForFunction(() => {
        const summary = document.querySelector('.search-summary');
        return summary.hidden && summary.getAttribute('aria-busy') === 'false';
      });
      assert.equal(await page.locator('.search-products-panel').isVisible(), false);
    });
    await t.test('a replaced query aborts its outstanding summary and cannot overwrite newer results', async () => {
      mode = 'normal';
      const oldRequest = page.waitForRequest((r) => r.url().endsWith('/gensearch') && r.postDataJSON()?.query === 'old intent');
      await input.fill('old intent');
      await oldRequest;
      const aborted = page.waitForEvent('requestfailed', (r) => r.url().endsWith('/gensearch') && r.postDataJSON()?.query === 'old intent');
      await input.fill('desert hiking');
      await aborted;
      await page.getByText('WKND summary: desert hiking', { exact: true }).waitFor();
      releaseSlow.splice(0).forEach((resolve) => resolve());
      assert.equal(await page.getByText('WKND summary: old intent', { exact: true }).count(), 0);
    });
    assert.deepEqual(errors, []);
  } finally {
    releaseSlow.splice(0).forEach((resolve) => resolve());
    await browser.close();
    await new Promise((resolve) => { server.close(resolve); });
  }
});
