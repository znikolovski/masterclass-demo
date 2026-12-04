/* eslint-disable import/no-extraneous-dependencies -- Existing browser tooling. */
/* eslint-disable no-await-in-loop, no-restricted-syntax -- Isolated timing scenarios. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { chromium } from 'playwright';

const root = new URL('../../', import.meta.url);
const scope = 'homepage-hero-mbox';

// The homepage's authored contract: a hero, then a Target section containing a fragment.
const columns = (title) => `<div><div class="columns-featured"><div>
  <div><picture><img src="${title.startsWith('Your') ? '/offer-image.svg' : '/image.svg'}"
  width="1200" height="900" alt="Climbing"></picture></div>
  <div><p>WKND Adventures</p><h2>${title}</h2><p>Plan your next adventure.</p>
  <p><a href="/gear">Explore gear</a></p></div>
  </div></div></div>`;
const control = columns('Sub-10 lb: What to Cut, What to Keep');
const offer = columns('Your climbing kit is one click from ready');
const content = `<div><div class="hero-adventure"><div><div><picture>
  <img src="/image.svg" width="1200" height="900" alt="Wild mountain landscape">
  </picture></div></div><div><div>WKND Adventures</div><div><h1>Wild Places</h1></div>
  <div>Stories from the outdoors.</div><div><a href="/gear">Explore</a></div></div></div></div>
  <div data-targetlocation="${scope}"><div class="fragment"><div><div>
  <a href="/fragments/columns-featured">Sub-10 lb: What to Cut, What to Keep</a>
  </div></div></div></div><div><h2>Browse by Activity</h2></div>`;

test('Target hides only pending zones, preserves dual delivery and commits once', {
  timeout: 120000,
}, async (t) => {
  const head = await readFile(new URL('head.html', root), 'utf8');
  const server = createServer(async (request, response) => {
    try {
      const url = new URL(request.url, 'http://localhost');
      if (url.pathname === '/') {
        response.setHeader('Content-Type', 'text/html');
        const enabled = url.searchParams.get('mode') !== 'off';
        response.end(`<!doctype html><html><head>
          <meta name="adobetarget" content="${enabled ? 'on' : 'off'}">
          <meta name="targetlive" content="on"><meta name="analytics" content="off">
          ${head}</head><body><header></header><main>${content}</main><footer></footer></body></html>`);
        return;
      }
      if (url.pathname === '/fragments/columns-featured.plain.html') {
        response.setHeader('Content-Type', 'text/html');
        response.end(control);
        return;
      }
      if (url.pathname === '/image.svg' || url.pathname === '/offer-image.svg') {
        response.setHeader('Content-Type', 'image/svg+xml');
        response.end('<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="900"><path fill="#234" d="M0 0h1200v900H0z"/></svg>');
        return;
      }
      if (url.pathname === '/nav.plain.html' || url.pathname === '/footer.plain.html') {
        response.setHeader('Content-Type', 'text/html');
        response.end('<div><p>WKND Adventures</p></div>');
        return;
      }
      if (url.pathname === '/blocks/columns-featured/columns-featured.js'
        && !url.searchParams.has('actual')) {
        response.setHeader('Content-Type', 'text/javascript');
        response.end(`import decorate from './columns-featured.js?actual';
          export default function (block) {
            window.targetTest.decorations.push(block.querySelector('h2')?.textContent.trim());
            return decorate(block);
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
  t.after(() => new Promise((resolve) => { server.close(resolve); }));
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const origin = `http://localhost:${server.address().port}`;

  for (const scenario of [
    {
      mode: 'offer', width: 390, delay: 200, cssDelay: 800,
    },
    {
      mode: 'offer', width: 900, delay: 200, cssDelay: 0,
    },
    {
      mode: 'offer', width: 1350, delay: 200, cssDelay: 0,
    },
    {
      mode: 'selector', width: 1350, delay: 200, cssDelay: 0,
    },
    {
      mode: 'css-failure', width: 390, delay: 200, cssDelay: 0,
    },
    {
      mode: 'control', width: 1350, delay: 200, cssDelay: 0,
    },
    {
      mode: 'late', width: 390, delay: 1600, cssDelay: 0,
    },
    {
      mode: 'failure', width: 1350, delay: 100, cssDelay: 0,
    },
    {
      mode: 'init-stall', width: 1350, delay: 0, cssDelay: 0,
    },
    {
      mode: 'off', width: 390, delay: 0, cssDelay: 0,
    },
  ]) {
    await t.test(`${scenario.mode} at ${scenario.width}px`, async (subtest) => {
      const page = await browser.newPage({ viewport: { width: scenario.width, height: 844 } });
      subtest.after(() => page.close());
      const errors = [];
      const consoleErrors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => {
        if (message.type() === 'error') consoleErrors.push(message.text());
      });
      await page.route('**/plugins/martech/src/alloy.min.js', (route) => route.fulfill({
        contentType: 'text/javascript', body: '',
      }));
      await page.route('https://assets.adobedtm.com/**', (route) => route.fulfill({
        contentType: 'text/javascript', body: '',
      }));
      if (scenario.cssDelay) {
        await page.route('**/blocks/columns-featured/columns-featured.css', async (route) => {
          await page.waitForTimeout(scenario.cssDelay);
          await route.continue();
        });
      }
      if (scenario.mode === 'css-failure') {
        await page.route(
          '**/blocks/columns-featured/columns-featured.css',
          (route) => route.abort(),
        );
      }
      await page.route('**/offer-image.svg*', async (route) => {
        await page.waitForTimeout(300);
        await route.continue();
      });
      await page.addInitScript(({
        mode, delay, html, location,
      }) => {
        if (mode === 'selector') document.fonts.load = () => Promise.resolve([]);
        window.targetTest = {
          calls: [], frames: [], reservations: [], decorations: [], eventCount: 0, loads: 0,
        };
        const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
        window.alloy = async (command, payload) => {
          window.targetTest.calls.push({ command, payload });
          if (command === 'configure' && mode === 'init-stall') await sleep(3000);
          if (command === 'sendEvent' && payload?.type === 'decisioning.propositionFetch') {
            await sleep(delay);
            if (mode === 'failure') throw new Error('Target backend unavailable');
            const propositions = [
              {
                id: 'selector',
                scope: '__view__',
                items: [{
                  schema: 'https://ns.adobe.com/personalization/dom-action',
                  data: { selector: `[data-targetlocation="${location}"] .columns-featured` },
                }],
              },
              {
                id: 'mbox',
                scope: location,
                items: [{
                  schema: 'https://ns.adobe.com/personalization/html-content-item',
                }],
              },
            ];
            return {
              propositions: mode === 'control' ? []
                : propositions.filter((p) => mode !== 'selector' || p.scope === '__view__'),
            };
          }
          if (command === 'applyPropositions') {
            // Both paths execute before martech emits completion.
            const block = document
              .querySelector(`[data-targetlocation="${location}"] .columns-featured`);
            if (mode === 'selector') {
              const template = document.createElement('div');
              template.innerHTML = html;
              block.replaceChildren(...template.querySelector('.columns-featured').childNodes);
            } else {
              if (block) block.innerHTML = html;
              document.querySelector(`[data-targetlocation="${location}"]`).innerHTML = html;
            }
            return {
              propositions: payload.propositions.map((p) => ({ ...p, renderAttempted: true })),
            };
          }
          return {};
        };
        window.addEventListener('martech:propositions-applied', () => {
          window.targetTest.eventCount += 1;
        });
        new MutationObserver((mutations) => {
          window.targetTest.loads += mutations.filter((m) => (
            m.attributeName === 'data-block-status'
            && m.target.classList.contains('columns-featured')
            && m.target.dataset.blockStatus === 'loading'
          )).length;
        }).observe(document, { subtree: true, attributes: true, attributeFilter: ['data-block-status'] });
        function sample() {
          const zone = document.querySelector(`main > .section[data-targetlocation="${location}"]`);
          if (zone?.classList.contains('target-pending')) {
            window.targetTest.reservations.push({
              height: zone.getBoundingClientRect().height,
              visibility: getComputedStyle(zone).visibility,
              minHeight: parseFloat(getComputedStyle(zone).minHeight),
              appeared: document.body.classList.contains('appear'),
            });
          }
          if (zone && document.body.classList.contains('appear')) {
            const block = zone.querySelector('.columns-featured');
            const image = block?.querySelector('img');
            const hero = document.querySelector('main > .section:first-child');
            window.targetTest.frames.push({
              time: performance.now(),
              visible: getComputedStyle(zone).visibility === 'visible'
                && getComputedStyle(zone).display !== 'none',
              pending: zone.classList.contains('target-pending'),
              title: zone.querySelector('h2')?.textContent.trim(),
              status: block?.dataset.blockStatus,
              layout: block ? getComputedStyle(block.firstElementChild).display : null,
              imageReady: Boolean(image?.complete && image?.naturalWidth),
              error: Boolean(zone.querySelector('[role="status"]')),
              height: zone.getBoundingClientRect().height,
              heroVisible: getComputedStyle(hero).visibility === 'visible',
            });
          }
          if (performance.now() < 6000) requestAnimationFrame(sample);
        }
        requestAnimationFrame(sample);
      }, {
        mode: scenario.mode, delay: scenario.delay, html: offer, location: scope,
      });

      await page.goto(`${origin}/?mode=${scenario.mode}`, { waitUntil: 'domcontentloaded' });
      await page.locator('body.appear').waitFor();
      if (scenario.mode === 'css-failure') {
        await page.getByRole('status').filter({
          hasText: 'Content could not be loaded.',
        }).waitFor({ state: 'visible', timeout: 6000 });
      } else {
        await page.locator('.target.target-ready .columns-featured[data-block-status="loaded"]')
          .waitFor({ state: 'visible' });
      }
      const loadsAtReveal = await page.evaluate(() => window.targetTest.loads);
      await page.waitForTimeout(scenario.mode === 'late' || scenario.mode === 'init-stall' ? 2000 : 400);
      const result = await page.evaluate(() => window.targetTest);
      const visible = result.frames.filter((frame) => frame.visible);
      assert(visible.length > 0);
      assert(result.frames.every((frame) => frame.heroVisible), 'Hero must not be prehidden.');
      if (scenario.mode === 'css-failure') {
        assert(visible.every((frame) => frame.error), 'Show an explicit error, not raw markup.');
        assert(consoleErrors.some((message) => message.includes('Failed to decorate Target content')));
        assert.deepEqual(errors, []);
        return;
      }
      assert(
        visible.every((frame) => frame.status === 'loaded' && frame.layout === 'flex'),
        `Visible intermediate markup: ${JSON.stringify(visible)}`,
      );
      if (scenario.mode !== 'off') {
        assert(visible.every((frame) => frame.imageReady), 'Do not reveal a blank offer image.');
      }
      assert.equal(result.loads, loadsAtReveal, 'No redundant decoration after reveal.');
      if (scenario.mode !== 'off') {
        const pending = result.reservations;
        assert(pending.length > 0, 'Zone must be hidden while waiting.');
        assert(pending.every((frame) => frame.visibility === 'hidden'));
        assert(
          pending.every((frame) => (
            frame.minHeight >= (scenario.width >= 900 ? 360 : 600)
            && (!frame.appeared || frame.height >= frame.minHeight)
          )),
          'Pending zone must retain a reserved height.',
        );
        assert(
          pending.filter((frame) => frame.appeared).every((frame) => (
            frame.height <= Math.max(...visible.map((state) => state.height)) + 100
          )),
          'Reservation must not grow repeatedly by counting section padding.',
        );
      }
      const applied = result.calls.filter((call) => call.command === 'applyPropositions');
      for (const title of new Set(result.decorations)) {
        assert.equal(
          result.decorations.filter((value) => value === title).length,
          1,
          `Decorate each block only once: ${JSON.stringify(result.decorations)}`,
        );
      }
      if (scenario.mode === 'offer' || scenario.mode === 'selector') {
        assert(
          visible.every((frame) => frame.title === 'Your climbing kit is one click from ready'),
          'Do not paint control before the selected offer.',
        );
        assert.equal(applied.length, 1);
        assert.deepEqual(
          applied[0].payload.propositions.map((p) => p.scope),
          scenario.mode === 'selector' ? ['__view__'] : ['__view__', scope],
        );
        assert.equal(applied[0].payload.metadata[scope].actionType, 'setHtml');
        assert.equal(result.eventCount, 1);
      } else {
        assert(visible.every((frame) => frame.title === 'Sub-10 lb: What to Cut, What to Keep'));
        assert.equal(applied.length, 0, 'Never apply a response after fallback.');
      }
      assert.deepEqual(errors, []);
    });
  }
});
