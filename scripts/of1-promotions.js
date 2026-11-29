import { buildBlock, readBlockConfig } from './aem.js';
import { getOf1Context } from './of1-context.js';

export default function buildOf1Promotions(main) {
  const pageMain = document.querySelector('main');
  const of1 = pageMain?.querySelector('.of1.block');
  if (!of1 || of1.dataset.commercePromotions !== 'contextual'
    || !main.querySelector('.cards, .adventure-facts, .product-comparison')) return;
  const sections = [...pageMain.children];
  const turn = sections.findLastIndex((section) => section.classList.contains('of1-turn-anchor'));
  if (main.querySelector('.of1-promotions') || sections.slice(turn + 1)
    .some((section) => section.querySelector('.of1-promotions'))) return;
  const { query } = getOf1Context(main);
  if (!query.trim()) return;
  const topics = [...pageMain.querySelectorAll('.generative-breadcrumb .breadcrumb-item')];
  const current = topics.findIndex((link) => link.hash === `#${sections[turn]?.id}`);
  const history = topics.slice(0, current < 0 ? topics.length : current)
    .map((link) => link.title || link.textContent.trim()).filter(Boolean).slice(-5);
  const adventures = [...new Set([...main.querySelectorAll('a[href]')]
    .map((link) => link.pathname.match(/^\/(?:blog|adventures)\/([a-z0-9-]+)\/?$/)?.[1])
    .filter(Boolean))].slice(0, 6);
  const comparison = main.querySelector('.product-comparison');
  const skus = comparison ? readBlockConfig(comparison).skus || '' : '';
  const rows = [
    ['query', query], ['history', JSON.stringify(history)],
    ['adventures', adventures.join(',')], ['skus', skus],
  ].map(([key, value]) => {
    const text = document.createElement('p');
    text.textContent = value;
    return [key, text];
  });
  const section = document.createElement('div');
  section.append(buildBlock('of1-promotions', rows));
  main.append(section);
}
