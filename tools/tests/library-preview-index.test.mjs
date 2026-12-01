import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import {
  normalizeBlockLibraryRow,
  toSidekickBlockRow,
} from '../sidekick/library-urls.mjs';

const ROOT = path.resolve(import.meta.dirname, '../..');
const PREVIEW_BASE = 'https://main--masterclass-demo--znikolovski.aem.page';
const CONTENT_BASE = 'https://content.da.live/znikolovski/masterclass-demo';

test('normalizes legacy content-first rows for EW previews', () => {
  const row = {
    name: 'Accordion FAQ',
    path: `${CONTENT_BASE}/blocks/accordion-faq/accordion-faq.html`,
    value: `${PREVIEW_BASE}/blocks/accordion-faq/accordion-faq.html`,
  };
  const normalized = normalizeBlockLibraryRow(row, PREVIEW_BASE, CONTENT_BASE);
  assert.deepEqual(normalized, {
    name: 'Accordion FAQ',
    path: `${PREVIEW_BASE}/blocks/accordion-faq/accordion-faq.html`,
    value: `${CONTENT_BASE}/blocks/accordion-faq/accordion-faq.html`,
  });
});

test('keeps correctly oriented EW rows unchanged', () => {
  const row = {
    name: 'Cards',
    path: `${PREVIEW_BASE}/blocks/cards/cards.html`,
    value: `${CONTENT_BASE}/blocks/cards/cards.html`,
  };
  assert.deepEqual(normalizeBlockLibraryRow(row, PREVIEW_BASE, CONTENT_BASE), row);
});

test('keeps Sidekick blocks on public preview URLs from either orientation', () => {
  const reversed = {
    name: 'Accordion FAQ',
    path: `${CONTENT_BASE}/blocks/accordion-faq/accordion-faq.html`,
    value: `${PREVIEW_BASE}/blocks/accordion-faq/accordion-faq.html`,
  };
  const expected = {
    name: 'Accordion FAQ',
    path: '/blocks/accordion-faq/accordion-faq.html',
    value: `${PREVIEW_BASE}/blocks/accordion-faq/accordion-faq.html`,
  };
  assert.deepEqual(toSidekickBlockRow(reversed, PREVIEW_BASE), expected);
  assert.deepEqual(toSidekickBlockRow(
    normalizeBlockLibraryRow(reversed, PREVIEW_BASE, CONTENT_BASE),
    PREVIEW_BASE,
  ), expected);
});

test('all checked-in EW block indexes use public preview paths', () => {
  [
    'library/blocks.json',
    'library/blocks-adventures.json',
    'library/blocks-aero.json',
    'library/blocks-business.json',
  ].forEach((file) => {
    const { data } = JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
    data.forEach((row) => {
      assert.match(row.path, /^https:\/\/[^/]+\.aem\.page\/blocks\//, `${file}: ${row.name}`);
      assert.match(row.value, /^https:\/\/content\.da\.live\//, `${file}: ${row.name}`);
    });
  });
});
