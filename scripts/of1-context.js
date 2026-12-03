import { buildBlock, readBlockConfig } from './aem.js';
import { getJourney, pushJourneyEvent } from './journey-analytics.js';

let initialQuery = '';
const initialized = new WeakSet();

export function initOf1Query(block) {
  if (initialized.has(block)) return;
  initialized.add(block);
  const params = new URLSearchParams(window.location.search);
  initialQuery = params.get('q') || params.get('llm_app_ctx') || readBlockConfig(block).query || '';
  getJourney();
  pushJourneyEvent('of1Arrival');
  const main = block.closest('main');
  const searches = new WeakSet();
  const results = new WeakSet();
  const observeTurns = () => {
    main.querySelectorAll('.of1-turn-anchor').forEach((anchor) => {
      if (!searches.has(anchor)) {
        searches.add(anchor);
        pushJourneyEvent('of1Search');
      }
      if (results.has(anchor)) return;
      let hasResults = false;
      for (let section = anchor.nextElementSibling; section; section = section.nextElementSibling) {
        if (section.classList.contains('of1-turn-anchor')) break;
        if (section.classList.contains('generated-section')) hasResults = true;
        if (hasResults && section.classList.contains('generative-suggestions')) {
          results.add(anchor);
          pushJourneyEvent('of1Results');
          break;
        }
      }
    });
  };
  new MutationObserver(observeTurns).observe(main, { childList: true });
  observeTurns();
  // The SDK removes the initial input before rendering; capture its query first.
  block.addEventListener('click', (event) => {
    const chip = event.target.closest('.of1-chip');
    if (chip) initialQuery = chip.dataset.query;
    else if (event.target.closest('.of1-submit')) {
      initialQuery = block.querySelector('.of1-input')?.value.trim() || '';
    }
  }, true);
  block.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && event.target.matches('.of1-input')) {
      initialQuery = event.target.value.trim();
    }
  }, true);
}

export function getOf1Context(source) {
  const main = document.querySelector('main');
  const children = [...main.children];
  const sourceIndex = children.findIndex((section) => section.contains(source));
  const anchor = (source?.isConnected
    ? children.slice(0, sourceIndex + 1).findLast((section) => section.classList.contains('of1-turn-anchor'))
    : null) || [...main.querySelectorAll('.of1-turn-anchor')].at(-1);
  // Breadcrumb titles retain the complete follow-up query, even when its label is truncated.
  const topic = [...main.querySelectorAll('.generative-breadcrumb .breadcrumb-item')]
    .find((link) => link.hash === `#${anchor?.id}`);
  const headings = [];
  const sections = [];
  for (let section = anchor?.nextElementSibling; section; section = section.nextElementSibling) {
    if (section.classList.contains('of1-turn-anchor')) break;
    if (section.classList.contains('generated-section')) {
      sections.push(section);
    }
  }
  // Pending blocks are decorated before the SDK attaches their result sections.
  const pending = source?.closest('main');
  if (pending && pending !== main) sections.push(pending);
  sections.forEach((section) => {
    section.querySelectorAll('.hero-adventure h1, .cards :is(h2, h3, h4, h5, h6)').forEach((heading) => {
      headings.push(heading.textContent);
    });
  });
  const productBlocks = sections.flatMap((section) => [...section.querySelectorAll('.product-comparison')]);
  const products = [...new Set(productBlocks.flatMap((block) => (
    [...block.querySelectorAll('.product-comparison__card h3')]
      .map((heading) => heading.textContent.replace(/\s+/g, ' ').trim()).filter(Boolean)
  )))];
  return {
    query: topic?.title || initialQuery,
    headings,
    experience: productBlocks.length ? 'product' : 'adventure',
    products,
  };
}

export function getOf1ArticleUrl(href) {
  const url = new URL(href, window.location.href);
  if (['http:', 'https:'].includes(url.protocol) && url.pathname.startsWith('/blog/')
    && /--masterclass-demo--znikolovski\.aem\.(page|live)$/.test(url.hostname)) {
    return `https://wknd-adventures.run.place${url.pathname}${url.search}${url.hash}`;
  }
  return href;
}

export function normalizeOf1Text(text) {
  return ` ${text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
}

export async function addOf1AdventureCards(main) {
  if (!main.querySelector('.adventure-facts') || main.querySelector('.cards')) return;
  const sections = [...document.querySelector('main').children];
  const turnStart = sections.findLastIndex((section) => section.classList.contains('of1-turn-anchor'));
  if (sections.slice(turnStart + 1).some((section) => section.querySelector('.cards'))) return;
  const section = document.createElement('div');
  try {
    const response = await fetch(new URL('../of1/config/knowledge.json', import.meta.url));
    if (!response.ok) throw new Error(`Adventure catalog returned HTTP ${response.status}`);
    const catalog = await response.json();
    const { query, headings } = getOf1Context(main);
    const matches = (text, entry) => normalizeOf1Text(text)
      .includes(normalizeOf1Text(entry.title));
    const articles = catalog.filter((entry) => (
      entry.type === 'product' && entry.title && entry.url
      && new URL(getOf1ArticleUrl(entry.url)).origin === 'https://wknd-adventures.run.place'
      && new URL(entry.url).pathname.startsWith('/blog/')
    ));
    const adventure = document.querySelectorAll('.of1-turn-anchor').length <= 1
      ? new URLSearchParams(window.location.search).get('adv') : null;
    const selected = articles.filter((entry) => entry.id === adventure);
    const queried = selected.length ? selected : articles.filter((entry) => matches(query, entry));
    const entries = queried.length ? queried
      : articles.filter((entry) => headings.some((heading) => matches(heading, entry)));
    if (entries.length) {
      const cards = buildBlock('cards', []);
      entries.forEach((entry) => {
        const row = document.createElement('div');
        const media = document.createElement('div');
        if (entry.images?.[0]) {
          const picture = document.createElement('picture');
          const image = document.createElement('img');
          [image.src] = entry.images;
          image.alt = entry.title;
          image.loading = 'lazy';
          picture.append(image);
          media.append(picture);
        }
        const body = document.createElement('div');
        const title = document.createElement('h3');
        title.textContent = entry.title;
        const description = document.createElement('p');
        description.textContent = entry.description || '';
        const link = document.createElement('a');
        link.href = getOf1ArticleUrl(entry.url);
        link.textContent = `Read the field notes: ${entry.title}`;
        body.append(title, description, link);
        row.append(media, body);
        cards.append(row);
      });
      section.append(cards);
    } else {
      const status = document.createElement('p');
      status.setAttribute('role', 'status');
      status.textContent = 'No matching published field notes were found for this adventure.';
      section.append(status);
    }
  } catch (error) {
    const status = document.createElement('p');
    status.setAttribute('role', 'status');
    status.textContent = 'Adventure field notes are unavailable right now. Please try again later.';
    section.append(status);
    // eslint-disable-next-line no-console -- surface source-data failures without removing chat
    console.error('Unable to load adventure field notes:', error);
  }
  main.prepend(section);
}

export function selectOf1Entries(entries, getTerms) {
  const context = getOf1Context();
  const matches = (text) => entries.filter((entry) => (
    getTerms(entry).some((term) => normalizeOf1Text(text).includes(normalizeOf1Text(term)))
  ));
  const selected = matches(context.query);
  return selected.length ? selected : matches(context.headings.join(' '));
}
