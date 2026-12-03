#!/usr/bin/env node
/**
 * Replays published card templates through the real OF1 SDK without model calls.
 * Run: node tools/scripts/test-of1-actions.mjs [http://localhost:3000] [screenshot-directory]
 */
import assert from 'node:assert/strict';
import path from 'node:path';
// eslint-disable-next-line import/no-extraneous-dependencies -- development-only browser checks
import { chromium } from 'playwright';

const base = process.argv[2] || 'http://localhost:3000';
const screenshots = process.argv[3];
const title = 'Ohrid & Ladakh + trails #WKND <camp> "weekend" \u2013 115 km';
const query = 'adventure-actions-regression';
const opening = 'Help me choose an adventure and work out what I should prepare.';
const corruptedImage = 'media_13959b15a585224ec329fd1f593db0e5da597b8.avif';
const canonicalImage = 'media_13959b15a585224ec329fd4f1f593db0e5da597b8.avif';
const browser = await chromium.launch();

try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  const intents = ['comparison', 'recommendation', 'discovery', 'budget', 'deep-dive'];
  const templates = await Promise.all(intents.map(async (intent) => {
    const response = await page.request.get(`${base}/templates/of1/${intent}.plain.html`);
    assert(response.ok(), `${intent} template returned ${response.status()}`);
    return { intent, html: await response.text() };
  }));
  const fixture = await page.evaluate(({ content, edgeTitle, badImage }) => {
    const sections = [];
    const sources = [];
    content.forEach(({ intent, html }) => {
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('.cards').forEach((cards) => {
        if (intent === 'comparison') {
          const first = cards.firstElementChild;
          first.querySelector('h3').textContent = edgeTitle;
          const image = first.querySelector('img');
          image.src = `https://llm-traffic-tracking--masterclass-demo--znikolovski.aem.live/of1/knowledge/${badImage}`;
          image.alt = 'Panoramic view of Ohrid city and Lake Ohrid at dusk, North Macedonia';
          first.querySelectorAll('source').forEach((source) => {
            source.srcset = `${image.src}?width=750&format=webply`;
          });
          const link = first.querySelector('a');
          const paragraph = doc.createElement('p');
          link.replaceWith(paragraph);
          paragraph.append(link);
        }
        [...cards.children].forEach((row) => {
          sources.push(row.querySelector('a').getAttribute('href'));
        });
        if (intent === 'comparison') {
          [
            'https://main--wknd-aero--znikolovski.aem.live/adventures/yosemite-rock-climbing',
            'https://main--wknd-aero--znikolovski.aem.live/book/flights?dest=FAT&adv=yosemite-rock-climbing',
          ].forEach((href) => {
            const aero = cards.lastElementChild.cloneNode(true);
            aero.querySelector('h3').textContent = 'WKND Aero Yosemite climbing';
            aero.querySelector('a').href = href;
            sources.push(href);
            cards.append(aero);
          });
          const noTitle = cards.firstElementChild.cloneNode(true);
          noTitle.querySelector('h3').remove();
          const noSource = cards.lastElementChild.cloneNode(true);
          noSource.querySelector('a').remove();
          cards.append(noTitle, noSource);
        }
        sections.push(cards.outerHTML);
      });
    });
    const cards = new DOMParser().parseFromString(sections[0], 'text/html');
    const titles = [...new Set([...cards.querySelectorAll('h2, h3, h4, h5, h6')]
      .map((heading) => heading.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean))];
    return { sections, sources, titles };
  }, { content: templates, edgeTitle: title, badImage: corruptedImage });
  assert(fixture.sections.length >= 4, 'Published templates must cover all card intents');
  const events = fixture.sections.map((html, index) => ({
    type: 'section', format: 'html', index, html, stylesheet: null,
  }));
  events.push(
    { type: 'suggestions', suggestions: [{ label: 'Keep exploring', query: 'Compare the routes' }] },
    { type: 'done', template: 'recommendation', title: 'Adventure actions' },
  );
  await page.route('**/api/generate', (route) => route.fulfill({
    contentType: 'application/x-ndjson',
    body: `${events.map((event) => JSON.stringify(event)).join('\n')}\n`,
  }));
  await page.route('https://cdn1.adoberesources.net/alloy/2.35.0/alloy.min.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      const queue = window.alloy.q;
      const execute = ([resolve, , [command]]) => resolve(command === 'getIdentity'
        ? { identity: { ECID: '11111111111111111111111111111111111111' } } : {});
      queue.push = execute;
      queue.forEach(execute);
    `,
  }));
  await page.route('https://experience.adobe.net/solutions/experience-platform-brand-concierge-web-agent/static-assets/main.js', (route) => route.fulfill({
    contentType: 'text/javascript',
    body: `
      window.adobe = { concierge: { bootstrap: async (options) => {
        const container = document.createElement('div');
        container.className = 'brand-concierge-container';
        const input = document.createElement('input');
        input.className = 'chat-input';
        input.setAttribute('aria-label', 'Type your message');
        window.testSubmissions = 0;
        const send = document.createElement('button');
        send.type = 'button';
        send.setAttribute('aria-label', 'Send message');
        send.addEventListener('click', () => {
          window.testSubmissions += 1;
          window.testLastSent = input.value;
          input.value = '';
        });
        container.append(input, send);
        document.querySelector(options.selector).append(container);
      } } };
    `,
  }));
  await page.goto(`${base}/of1?q=${query}`);
  await page.waitForFunction((count) => (
    document.querySelectorAll('.generated-section .cards-card-actions').length === count
  ), fixture.sources.length);
  const actions = page.locator('.generated-section .cards-card-actions');
  const sources = await actions.locator('a.secondary').evaluateAll((links) => (
    links.map((link) => link.href)
  ));
  assert.deepEqual(sources, fixture.sources.map((href) => {
    const url = new URL(href, base);
    return url.pathname.startsWith('/blog/')
      ? `https://wknd-adventures.run.place${url.pathname}${url.search}${url.hash}` : url.href;
  }));
  assert.equal(await actions.locator('a.primary').count(), 0);
  assert.equal(await actions.locator('a').count(), fixture.sources.length);
  const panel = page.locator('.generated-section .sherpa-options');
  assert.equal(await panel.count(), 1);
  assert(await panel.evaluate((block) => (
    !block.closest('.cards')
    && block.closest('.section').nextElementSibling.querySelector('.cards')
  )));
  const chat = panel.getByRole('link', { name: 'Chat with WKND Sherpa', exact: true });
  const prompt = `${opening} My current search is: ${query}. The options shown include: ${fixture.titles.join('; ')}.`;
  const fragment = `#sherpa?prompt=${encodeURIComponent(prompt)}&send=true`;
  assert.equal(await chat.getAttribute('href'), fragment);
  assert.equal(await chat.getAttribute('aria-haspopup'), 'dialog');
  assert.equal(await page.getByRole('link', { name: 'View WKND Aero experience about WKND Aero Yosemite climbing' })
    .getAttribute('href'), 'https://main--wknd-aero--znikolovski.aem.live/adventures/yosemite-rock-climbing');
  assert.equal(await page.getByRole('link', { name: 'Find flights with WKND Aero about WKND Aero Yosemite climbing' })
    .getAttribute('href'), 'https://main--wknd-aero--znikolovski.aem.live/book/flights?dest=FAT&adv=yosemite-rock-climbing');
  const idempotence = await page.evaluate(async (html) => {
    const { decorateMain } = await import(new URL('/scripts/scripts.js', window.location.origin).href);
    const anchor = document.createElement('div');
    anchor.className = 'of1-turn-anchor';
    document.querySelector('main').append(anchor);
    const detached = document.createElement('main');
    detached.innerHTML = `<div>${html}</div>`;
    decorateMain(detached);
    const before = detached.querySelectorAll('.cards-card-actions').length;
    const panelsBefore = detached.querySelectorAll('.sherpa-options').length;
    decorateMain(detached);
    const after = detached.querySelectorAll('.cards-card-actions').length;
    const panelsAfter = detached.querySelectorAll('.sherpa-options').length;
    const attached = document.createElement('main');
    attached.innerHTML = `<div>${html}</div>`;
    document.body.append(attached);
    decorateMain(attached);
    const authored = attached.querySelectorAll('.cards-card-actions').length;
    const authoredPanels = attached.querySelectorAll('.sherpa-options').length;
    attached.remove();
    anchor.remove();
    const invalid = document.createElement('main');
    invalid.innerHTML = '<div><div class="cards"><div>'
      + '<div>No heading or destination</div></div></div></div>';
    decorateMain(invalid);
    const invalidPanels = invalid.querySelectorAll('.sherpa-options').length;
    return {
      before, after, authored, panelsBefore, panelsAfter, authoredPanels, invalidPanels,
    };
  }, fixture.sections[0]);
  assert.deepEqual(idempotence, {
    before: 4,
    after: 4,
    authored: 0,
    panelsBefore: 1,
    panelsAfter: 1,
    authoredPanels: 0,
    invalidPanels: 0,
  });
  const articleLinks = await page.evaluate(async () => {
    const { decorateMain } = await import(new URL('/scripts/scripts.js', window.location.origin).href);
    const article = '/blog/ohrid-macedonia?ref=of1&topic=lake%20walk#field-notes';
    const canonical = `https://wknd-adventures.run.place${article}`;
    const cases = [
      [article, canonical],
      [`https://main--masterclass-demo--znikolovski${article}`, canonical],
      [`https://main--masterclass-demo--znikolovski.aem.live${article}`, canonical],
      [`https://main--masterclass-demo--znikolovski.aem.page${article}`, canonical],
      [`https://llm-traffic-tracking--masterclass-demo--znikolovski.aem.live${article}`, canonical],
      [`//main--masterclass-demo--znikolovski.aem.live${article}`, canonical],
      [canonical, canonical],
      [`https://example.com${article}`, `https://example.com${article}`],
      [`https://main--other-site--znikolovski.aem.live${article}`,
        `https://main--other-site--znikolovski.aem.live${article}`],
      [`https://main--masterclass-demo--znikolovski.aem.live.evil.example${article}`,
        `https://main--masterclass-demo--znikolovski.aem.live.evil.example${article}`],
      ['https://main--wknd-aero--znikolovski.aem.live/book/flights?dest=OHD&adv=ohrid-macedonia',
        'https://main--wknd-aero--znikolovski.aem.live/book/flights?dest=OHD&adv=ohrid-macedonia'],
      ['/book/flights?dest=PDL&adv=learn-to-surf-azores',
        'https://main--wknd-aero--znikolovski.aem.live/book/flights?dest=PDL&adv=learn-to-surf-azores'],
      ['/fare-conditions?lang=en#fees',
        'https://main--wknd-aero--znikolovski.aem.live/fare-conditions?lang=en#fees'],
      ['/fare-conditions/',
        'https://main--wknd-aero--znikolovski.aem.live/fare-conditions/'],
      ['/fare-conditions-extra',
        'https://main--masterclass-demo--znikolovski.aem.live/fare-conditions-extra'],
      ['#sherpa?prompt=Ohrid&send=true', '#sherpa?prompt=Ohrid&send=true'],
      ['mailto:hello@example.com', 'mailto:hello@example.com'],
    ];
    const detached = document.createElement('main');
    const section = document.createElement('div');
    cases.forEach(([href]) => {
      const paragraph = document.createElement('p');
      const link = document.createElement('a');
      link.setAttribute('href', href);
      link.textContent = 'Field notes';
      paragraph.append(link);
      section.append(paragraph);
    });
    detached.append(section);
    decorateMain(detached);
    return [...detached.querySelectorAll('a')].map((link, index) => ({
      actual: link.getAttribute('href'), expected: cases[index][1],
    }));
  });
  articleLinks.forEach(({ actual, expected }) => assert.equal(actual, expected));
  process.stdout.write('PASS public field-notes origin, AEM aliases, query/fragment preservation and external-link isolation\n');
  process.stdout.write('PASS pre-card Sherpa panel, browsing-only cards, all intents, destinations, encoding and idempotence\n');

  await page.getByRole('button', { name: 'Chat with WKND Sherpa' }).waitFor({ timeout: 60000 });
  await chat.focus();
  await chat.press('Enter');
  const input = page.frameLocator('.wknd-sherpa-frame').getByRole('textbox', { name: 'Type your message' });
  await page.waitForFunction((expected) => (
    document.querySelector('.wknd-sherpa-frame')?.contentDocument
      ?.defaultView.testLastSent === expected
  ), prompt);
  assert.equal(await input.evaluate(() => window.testLastSent), prompt);
  assert.equal(await input.evaluate(() => window.testSubmissions), 1);
  assert.equal(await page.evaluate(() => window.location.search), `?q=${query}`);
  assert.equal(await page.evaluate(() => window.location.hash), fragment);
  await input.fill('A different draft');
  await page.getByRole('button', { name: 'Close WKND Sherpa' }).click();
  await chat.click();
  await page.waitForFunction(() => (
    document.querySelector('.wknd-sherpa-frame').contentWindow.testSubmissions === 2
  ));
  assert.equal(await input.evaluate(() => window.testLastSent), prompt);
  await page.getByRole('button', { name: 'Close WKND Sherpa' }).click();
  process.stdout.write('PASS keyboard activation, existing popup, exact prompt and one automatic send per activation\n');

  await page.evaluate(() => document.fonts.ready);
  await [375, 768, 1200, 1774].reduce(async (previous, width) => {
    await previous;
    await page.setViewportSize({ width, height: 900 });
    const columns = await page.locator('.generated-section .cards > ul').evaluateAll((grids) => (
      grids.map((grid) => getComputedStyle(grid).gridTemplateColumns.split(' ').length)
    ));
    columns.forEach((count) => assert.equal(count, width < 600 ? 1 : 2));
    const measurements = await actions.locator('a').or(chat).evaluateAll((links) => links.map((link) => {
      const bounds = link.getBoundingClientRect();
      const text = document.createRange();
      text.selectNodeContents(link);
      const textBounds = text.getBoundingClientRect();
      return {
        left: bounds.left,
        right: bounds.right,
        height: bounds.height,
        textFits: textBounds.left >= bounds.left && textBounds.right <= bounds.right
          && textBounds.top >= bounds.top && textBounds.bottom <= bounds.bottom,
        whiteSpace: getComputedStyle(link).whiteSpace,
      };
    }));
    measurements.forEach((measurement) => {
      assert(measurement.left >= 0 && measurement.right <= width, JSON.stringify(measurement));
      assert(measurement.height >= 44);
      assert(measurement.textFits, 'Action text must not be clipped');
      assert.equal(measurement.whiteSpace, 'normal');
    });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
    if (screenshots) {
      const card = page.locator('.generated-section .cards > ul > li').first();
      await card.locator('img').scrollIntoViewIfNeeded();
      await page.waitForFunction(() => {
        const image = document.querySelector('.generated-section .cards img');
        return image.complete && image.naturalWidth > 0;
      });
      await card.screenshot({ path: path.join(screenshots, `of1-sherpa-actions-${width}.png`) });
      await panel.screenshot({ path: path.join(screenshots, `of1-sherpa-panel-${width}.png`) });
    }
  }, Promise.resolve());
  const firstImage = page.locator('.generated-section .cards img').first();
  await firstImage.scrollIntoViewIfNeeded();
  await page.waitForFunction((expected) => {
    const image = document.querySelector('.generated-section .cards img');
    return image.naturalWidth > 0 && image.currentSrc.includes(expected);
  }, canonicalImage);
  assert((await firstImage.getAttribute('src')).includes(canonicalImage));
  assert((await firstImage.locator('..').locator('source').first().getAttribute('srcset')).includes(canonicalImage));
  process.stdout.write('PASS corrupted native image ID restored through captured caption and responsive sources\n');
  const singleCard = await page.evaluate(() => {
    const grid = document.querySelector('.generated-section .cards > ul');
    [...grid.children].slice(1).forEach((card) => card.remove());
    const bounds = grid.getBoundingClientRect();
    return {
      columns: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
      width: bounds.width,
      left: bounds.left,
      right: bounds.right,
      parent: grid.parentElement.getBoundingClientRect().toJSON(),
    };
  });
  assert.equal(singleCard.columns, 1);
  assert(singleCard.width <= 480);
  assert(Math.abs((singleCard.left + singleCard.right)
    - (singleCard.parent.left + singleCard.parent.right)) < 1);
  const followUpQuery = 'Compare Ohrid & Ladakh + permits #WKND <camp> "weekend"';
  await page.locator('.generative-suggestions:not(.dimmed) .suggestion-input').fill(followUpQuery);
  await page.locator('.generative-suggestions:not(.dimmed) .suggestion-input').press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.sherpa-options').length === 2);
  const followUpChat = panel.last().getByRole('link', { name: 'Chat with WKND Sherpa', exact: true });
  const followUpPrompt = `${opening} My current search is: ${followUpQuery}. The options shown include: ${fixture.titles.join('; ')}.`;
  assert.equal(
    await followUpChat.getAttribute('href'),
    `#sherpa?prompt=${encodeURIComponent(followUpPrompt)}&send=true`,
  );
  assert.equal(await chat.first().getAttribute('href'), fragment);
  await followUpChat.click();
  await page.waitForFunction((expected) => (
    document.querySelector('.wknd-sherpa-frame').contentWindow.testLastSent === expected
  ), followUpPrompt);
  assert.equal(await input.evaluate(() => window.testSubmissions), 3);
  await page.getByRole('button', { name: 'Close WKND Sherpa' }).click();

  const productOpening = 'Help me choose WKND products and compare which options best fit my needs.';
  const productQuery = 'waterproof jacket & layers #WKND';
  const productNames = ['Alpine & Shell + Jacket #WKND "storm"', 'Torrent Rain Jacket'];
  const addProductResult = async (names) => page.evaluate((titles) => {
    const section = document.createElement('div');
    section.className = 'section generated-section';
    const comparison = document.createElement('div');
    comparison.className = 'product-comparison';
    titles.forEach((name) => {
      const card = document.createElement('article');
      card.className = 'product-comparison__card';
      const heading = document.createElement('h3');
      heading.textContent = name;
      card.append(heading);
      comparison.append(card);
    });
    section.append(comparison);
    document.querySelector('main').append(section);
  }, names);
  const nextTurn = async (text, panels) => {
    await page.waitForFunction(() => (
      document.querySelector('.wknd-sherpa-launcher')?.getAttribute('aria-expanded') === 'false'
    ));
    const search = page.locator('.generative-suggestions:not(.dimmed) .suggestion-input');
    await search.fill(text);
    await search.press('Enter');
    await page.waitForFunction((count) => document.querySelectorAll('.sherpa-options').length === count, panels)
      .catch(async (error) => {
        process.stderr.write(`${JSON.stringify({
          expectedPanels: panels,
          actualPanels: await panel.count(),
          pageErrors: errors,
          content: (await page.locator('main').innerText()).slice(-1800),
        })}\n`);
        throw error;
      });
  };
  await nextTurn(productQuery, 3);
  // Product data can finish loading after the Sherpa block is decorated.
  await addProductResult([...productNames, productNames[0]]);
  const productChat = panel.last().getByRole('link', { name: 'Chat with WKND Sherpa', exact: true });
  const productPrompt = `${productOpening} My current search is: ${productQuery}. The products shown include: ${productNames.join('; ')}.`;
  await productChat.click();
  await page.waitForFunction((expected) => (
    document.querySelector('.wknd-sherpa-frame').contentWindow.testLastSent === expected
  ), productPrompt);
  assert.equal(await input.evaluate(() => window.testSubmissions), 4);
  assert.equal(await productChat.getAttribute('href'), `#sherpa?prompt=${encodeURIComponent(productPrompt)}&send=true`);
  await page.getByRole('button', { name: 'Close WKND Sherpa' }).click();

  await nextTurn('Show waterproof jackets under AUD 1', 4);
  await addProductResult([]);
  await panel.last().getByRole('link', { name: 'Chat with WKND Sherpa', exact: true }).click();
  const emptyProductPrompt = `${productOpening} My current search is: Show waterproof jackets under AUD 1.`;
  await page.waitForFunction((expected) => (
    document.querySelector('.wknd-sherpa-frame').contentWindow.testLastSent === expected
  ), emptyProductPrompt);
  assert.equal(await input.evaluate(() => window.testSubmissions), 5);
  await page.getByRole('button', { name: 'Close WKND Sherpa' }).click();

  await panel.nth(2).getByRole('link', { name: 'Chat with WKND Sherpa', exact: true }).click();
  await page.waitForFunction((expected) => (
    document.querySelector('.wknd-sherpa-frame').contentWindow.testLastSent === expected
  ), productPrompt);
  assert.equal(await input.evaluate(() => window.testSubmissions), 6);
  await page.getByRole('button', { name: 'Close WKND Sherpa' }).click();
  await chat.first().click();
  await page.waitForFunction((expected) => (
    document.querySelector('.wknd-sherpa-frame').contentWindow.testLastSent === expected
  ), prompt);
  assert.equal(await input.evaluate(() => window.testSubmissions), 7);
  await page.getByRole('button', { name: 'Close WKND Sherpa' }).click();
  process.stdout.write('PASS product-specific auto-send, delayed product names, no-match context and retained per-turn adventure/product handoffs\n');
  await page.locator('.generative-suggestions:not(.dimmed) .suggestion-restart').click();
  await page.waitForURL(`${base}/of1`);
  assert.equal(await page.locator('.sherpa-options').count(), 0);
  process.stdout.write('PASS current-turn follow-up context, one panel per streamed response, retained earlier prompt and restart\n');
  assert.deepEqual(errors, []);
  await page.goto(`${base}/templates/of1/comparison`);
  await page.locator('.cards[data-block-status="loaded"]').waitFor();
  assert.equal(await page.locator('.cards-card-actions').count(), 0);
  assert.equal(await page.locator('.sherpa-options').count(), 0);
  process.stdout.write('PASS wrapped actions and at most two columns at 375/768/1200/1774 px, authored-card isolation and no page errors\n');

  const provenance = await browser.newPage();
  await provenance.route('**/of1/config/knowledge-pages.json', (route) => route.fulfill({
    contentType: 'application/json',
    body: JSON.stringify([{
      blocks: [
        { tag: 'img', alt: 'Ambiguous caption', src: `https://example.com/${canonicalImage}` },
        { tag: 'img', alt: 'Ambiguous caption', src: 'https://example.com/media_1e4b49be43a70d306b1c312d0d78dd369b5ccce40.jpg' },
      ],
    }]),
  }));
  await provenance.goto(`${base}/templates/of1/comparison`);
  const refused = await provenance.evaluate(async (filename) => {
    const { restoreGeneratedImage } = await import(new URL('/scripts/of1-images.js', window.location.origin).href);
    return Promise.all(['', 'Unknown caption', 'Ambiguous caption'].map(async (alt) => {
      const image = document.createElement('img');
      image.src = new URL(`/of1/knowledge/${filename}`, window.location.origin).href;
      image.alt = alt;
      const original = image.src;
      return restoreGeneratedImage(image).then(
        () => ({ error: null, unchanged: image.src === original }),
        (error) => ({ error: error.message, unchanged: image.src === original }),
      );
    }));
  }, corruptedImage);
  refused.forEach((result) => assert(result.error && result.unchanged));
  assert(refused[0].error.includes('no caption'));
  assert(refused[1].error.includes('0 assets'));
  assert(refused[2].error.includes('2 assets'));
  await provenance.close();
  process.stdout.write('PASS missing, unknown and ambiguous captions refuse image substitution\n');

  const deepDiveTitle = 'Ohrid: City of a Thousand Churches';
  const deepDiveQuery = `Tell me about ${deepDiveTitle} \u2014 North Macedonia Travel`;
  events.splice(
    0,
    events.length,
    {
      type: 'section', format: 'html', index: 0, html: `<div class="hero-adventure"><div><div><h1>${deepDiveTitle}</h1></div></div></div>`,
    },
    ...[1, 2].map((index) => ({
      type: 'section',
      format: 'html',
      index,
      html: '<div class="adventure-facts"><div><div>Location</div><div>Ohrid, North Macedonia</div></div></div>',
    })),
    { type: 'suggestions', suggestions: [{ label: 'Keep exploring', query: 'Yosemite' }] },
    { type: 'done', template: 'deep-dive', title: deepDiveTitle },
  );
  const handoffUrl = `${base}/of1?llm_app_ctx=${encodeURIComponent(deepDiveQuery)}&adv=ohrid-city-of-thousand-churches&redirectUrl=https%3A%2F%2Fchatgpt.com%2F`;
  await page.goto(handoffUrl);
  const deepDivePanel = page.locator('.generated-section .sherpa-options');
  const adventureCards = page.locator('.generated-section .cards');
  const story = adventureCards.getByRole('link', { name: `Read the field notes: ${deepDiveTitle}`, exact: true });
  await story.waitFor();
  await page.locator('.generative-suggestions').waitFor();
  assert.equal(await deepDivePanel.count(), 1, 'one deep-dive panel across streamed facts sections');
  assert.equal(await adventureCards.count(), 1, 'one source-backed adventure block across streamed facts sections');
  assert.equal(await adventureCards.locator('h3').textContent(), deepDiveTitle);
  assert((await adventureCards.locator('.cards-card-body p').textContent()).includes('365 churches'));
  const adventureImage = adventureCards.locator('img');
  await adventureImage.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const image = document.querySelector('.generated-section .cards img');
    return image?.complete && image.naturalWidth > 0;
  });
  assert((await adventureImage.getAttribute('src')).includes('media_1f5e8ce9a3361d68e8d6879f1e4f96af02aabd37b'));
  assert.equal(await story.getAttribute('href'), 'https://wknd-adventures.run.place/blog/ohrid-city-of-thousand-churches');
  const deepDiveChat = deepDivePanel.getByRole('link', { name: 'Chat with WKND Sherpa', exact: true });
  const deepDivePrompt = new URLSearchParams((await deepDiveChat.getAttribute('href')).split('?')[1]);
  assert.equal(deepDivePrompt.get('send'), 'true');
  assert(deepDivePrompt.get('prompt').includes(deepDiveQuery));
  assert(deepDivePrompt.get('prompt').includes(`The options shown include: ${deepDiveTitle}.`));
  await [375, 768, 1280].reduce(async (previous, width) => {
    await previous;
    await page.setViewportSize({ width, height: 900 });
    assert(await deepDiveChat.isVisible());
    assert(await story.isVisible());
    assert(await adventureCards.isVisible());
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }, Promise.resolve());
  const shortHandoff = new URL(handoffUrl);
  shortHandoff.searchParams.set('llm_app_ctx', 'Ohrid');
  await page.goto(shortHandoff.href);
  await story.waitFor();
  await page.locator('.generative-suggestions').waitFor();
  assert.equal(await adventureCards.count(), 1, 'initial adv resolves the exact article without a full title in the query');
  // Follow-ups must not reuse the original incoming adventure identifier.
  events[0].html = '<div class="hero-adventure"><div><div><h1>Yosemite</h1></div></div></div>';
  await page.locator('.generative-suggestions:not(.dimmed) .suggestion-input').fill('Yosemite');
  await page.locator('.generative-suggestions:not(.dimmed) .suggestion-submit').click();
  await page.waitForFunction(() => document.querySelectorAll('.generative-suggestions').length === 2);
  assert.equal(await deepDivePanel.count(), 2);
  assert.equal(await adventureCards.count(), 1, 'follow-up must not add another card for the initial adventure');
  await page.getByRole('status')
    .filter({ hasText: 'No matching published field notes were found for this adventure.' })
    .first().waitFor();
  assert.equal(await story.count(), 1, 'earlier turn retains its source');
  await page.route('**/of1/config/knowledge.json', (route) => route.fulfill({ status: 503, body: 'Unavailable' }));
  await page.goto(handoffUrl);
  const sourceStatus = page.locator('.generated-section').getByRole('status')
    .filter({ hasText: 'Adventure field notes are unavailable right now.' });
  await sourceStatus.first().waitFor();
  assert((await sourceStatus.first().textContent()).includes('unavailable'));
  assert(await deepDiveChat.isVisible(), 'source failure must not remove Sherpa');
  assert.equal(await adventureCards.count(), 0);
  assert.deepEqual(errors, []);
  process.stdout.write('PASS card-free Ohrid adventure card with published image/summary/source and Sherpa, responsive layout, streamed deduplication, follow-up isolation and catalog failure\n');
} finally {
  await browser.close();
}
