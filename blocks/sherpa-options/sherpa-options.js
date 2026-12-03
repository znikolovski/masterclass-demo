import { getOf1ArticleUrl, getOf1Context, normalizeOf1Text } from '../../scripts/of1-context.js';

export default async function decorate(block) {
  const { query } = getOf1Context(block);
  const titles = [...new Set([...block.closest('main').querySelectorAll('.cards :is(h2, h3, h4, h5, h6)')]
    .map((heading) => heading.textContent.replace(/\s+/g, ' ').trim())
    .filter(Boolean))];
  if (block.closest('main').querySelector('.adventure-facts')) {
    titles.push(...getOf1Context(block).headings.filter((heading) => !titles.includes(heading)));
  }
  const adventurePrompt = [
    'Help me choose an adventure and work out what I should prepare.',
    query ? `My current search is: ${query}.` : '',
    titles.length ? `The options shown include: ${titles.join('; ')}.` : '',
  ].filter(Boolean).join(' ');
  const chat = block.querySelector('a[href^="#sherpa"]');
  if (chat) {
    const updatePrompt = () => {
      const { experience, products } = getOf1Context(block);
      const prompt = experience === 'product' ? [
        'Help me choose WKND products and compare which options best fit my needs.',
        query ? `My current search is: ${query}.` : '',
        products.length ? `The products shown include: ${products.join('; ')}.` : '',
      ].filter(Boolean).join(' ') : adventurePrompt;
      chat.href = `#sherpa?prompt=${encodeURIComponent(prompt)}&send=true`;
    };
    updatePrompt();
    chat.addEventListener('click', updatePrompt);
    chat.className = 'button primary';
    chat.setAttribute('aria-haspopup', 'dialog');
    chat.setAttribute('aria-controls', 'wknd-sherpa-dialog');
  }
  const panel = document.createElement('div');
  panel.className = 'sherpa-options-panel';
  [...block.children].forEach((row) => {
    [...row.children].forEach((cell) => panel.append(...cell.childNodes));
  });
  block.replaceChildren(panel);
  const pending = block.closest('main');
  if (!pending.querySelector('.adventure-facts') || pending.querySelector('.cards')) return;
  const sources = document.createElement('p');
  panel.append(sources);
  try {
    const response = await fetch(new URL('../../of1/config/knowledge.json', import.meta.url));
    if (!response.ok) throw new Error(`Adventure catalog returned HTTP ${response.status}`);
    const catalog = await response.json();
    const { headings } = getOf1Context(block);
    const matches = (text, entry) => normalizeOf1Text(text)
      .includes(normalizeOf1Text(entry.title));
    const articles = catalog.filter((entry) => (
      entry.type === 'product' && entry.title && entry.url
      && new URL(getOf1ArticleUrl(entry.url)).origin === 'https://wknd-adventures.run.place'
      && new URL(entry.url).pathname.startsWith('/blog/')
    ));
    const selected = articles.filter((entry) => matches(query, entry));
    const entries = selected.length ? selected
      : articles.filter((entry) => headings.some((heading) => matches(heading, entry)));
    if (!entries.length) {
      sources.textContent = 'No matching published field notes were found for this adventure.';
      sources.setAttribute('role', 'status');
    }
    entries.forEach((entry, index) => {
      const link = document.createElement('a');
      link.href = getOf1ArticleUrl(entry.url);
      link.textContent = `Read the field notes: ${entry.title}`;
      if (index) sources.append(document.createElement('br'));
      sources.append(link);
    });
  } catch (error) {
    sources.textContent = 'Adventure field notes are unavailable right now. Please try again later.';
    sources.setAttribute('role', 'status');
    // eslint-disable-next-line no-console -- surface source-data failures without removing chat
    console.error('Unable to load adventure field notes:', error);
  }
}
