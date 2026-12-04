/**
 * Post-injection decoration for Adobe Target HTML offers on EDS pages.
 *
 * DA Send to Target exports undecorated markup (semantic block tables, not
 * `.block` / `data-block-status`). After Web SDK injects an offer, this module
 * runs the normal EDS block pipeline (decorateBlock → loadBlock) on that subtree.
 *
 * @see https://docs.da.live/administrators/guides/prepare-menu/send-to-adobe-target
 * @see https://www.aem.live/developer/target-integration
 * @see docs/TARGET-PERSONALIZATION-PLAN.md
 */

import {
  decorateBlock,
  decorateIcons,
  loadCSS,
} from './aem.js';
import { getBlockStylesheetHref, loadSiteBlock } from './aero-blocks.js';
import { optimizePictures } from './media.js';

/** @returns {string} */
export function getTargetZoneSelector() {
  return '[data-targetlocation]';
}

/** @type {'setHtml'} */
export const TARGET_APPLY_ACTION = 'setHtml';

const TARGET_METADATA_KEYS = ['target', 'adobetarget', 'adobe-target'];
const TARGET_REVEAL_TIMEOUT_MS = 2500;
const dirtyTargetZones = new Set();
const replacedTargetBlocks = new WeakSet();
const failedTargetStylesheets = new WeakSet();
let targetDecisionPending = false;
let targetDeadline = 0;
let targetRefreshPromise = null;
let targetRevealTimer = null;
let targetSizeObserver = null;
let targetObserver = null;
let suppressTargetObserver = false;

/**
 * Target preview / QA session (query params or at_qa_mode cookie set by Web SDK).
 * @param {Document} [doc]
 * @returns {boolean}
 */
export function isTargetPreviewSession(doc = document) {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.has('at_preview_token') || params.has('at_preview_index')) return true;
  }
  const cookie = doc.cookie || (typeof document !== 'undefined' ? document.cookie : '');
  return /(?:^|;\s*)at_qa_mode=/.test(cookie);
}

/**
 * Page metadata targetlive: on — request named mbox scopes without QA params (go-live).
 * @param {Document} [doc]
 * @returns {boolean}
 */
export function isTargetLiveDeliveryEnabled(doc = document) {
  const meta = doc.querySelector('meta[name="targetlive"]');
  const value = meta?.content?.trim().toLowerCase() || '';
  return value === 'on' || value === 'true' || value === 'yes';
}

/**
 * Whether to request named Target mbox scopes (vs __view__ only).
 * @param {Document} [doc]
 * @returns {boolean}
 */
export function shouldRequestNamedTargetScopes(doc = document) {
  return isTargetPreviewSession(doc) || isTargetLiveDeliveryEnabled(doc);
}

/**
 * Whether page metadata opts in to Adobe Target delivery.
 * @returns {boolean}
 */
function isTargetPersonalizationEnabled() {
  if (typeof document === 'undefined') return false;
  return TARGET_METADATA_KEYS.some((key) => {
    const meta = document.querySelector(`meta[name="${key}"]`);
    const value = meta?.content?.trim().toLowerCase() || '';
    return value === 'on' || value === 'true' || value === 'yes';
  });
}

/**
 * @param {Element} section
 */
export function markTargetZone(section) {
  if (!section?.dataset?.targetlocation) return;
  section.classList.add('target');
  const isLcpSection = section.classList.contains('lcp-section')
    || Boolean(section.querySelector('.hero-adventure, .carousel-hero, .hero'));
  if (isLcpSection || !isTargetPersonalizationEnabled() || !shouldRequestNamedTargetScopes()) {
    section.classList.add('target-ready');
  }
}

/**
 * Prefer outermost zone per location (section over nested wrapper).
 * @param {Element} main
 * @returns {Element[]}
 */
export function getTargetZones(main) {
  if (!main) return [];
  const zones = [...main.querySelectorAll(getTargetZoneSelector())];
  return zones.filter((zone) => !zone.parentElement?.closest('[data-targetlocation]'));
}

/**
 * Named Target mbox scopes from outermost page zones (after section hoisting).
 * @param {Element} [main]
 * @param {Document} [doc]
 * @returns {string[]}
 */
export function getTargetDecisionScopes(main = document.querySelector('main'), doc = document) {
  if (!shouldRequestNamedTargetScopes(doc)) return [];
  if (!main) return [];
  return getTargetZones(main)
    .map((zone) => zone.dataset.targetlocation?.trim())
    .filter(Boolean);
}

/**
 * applyPropositions metadata for form-based Target activities — maps each mbox scope
 * to the EDS zone selector authored via data-targetlocation / section metadata.
 * @see https://experienceleague.adobe.com/en/docs/platform-learn/migrate-target-to-websdk/render-form-based-activities
 * @param {Element} [main]
 * @param {Document} [doc]
 * @returns {Record<string, {selector: string, actionType: string}>}
 */
export function buildTargetApplyMetadata(main = document.querySelector('main'), doc = document) {
  if (!shouldRequestNamedTargetScopes(doc)) return {};
  if (!main) return {};
  const metadata = {};
  getTargetZones(main).forEach((zone) => {
    const scope = zone.dataset.targetlocation?.trim();
    if (!scope || metadata[scope]) return;
    metadata[scope] = {
      selector: `[data-targetlocation="${scope.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`,
      actionType: TARGET_APPLY_ACTION,
    };
  });
  return metadata;
}

/**
 * Hoist nested data-targetlocation onto the parent .section (DA zone guidance).
 * @param {Element} main
 */
export function hoistTargetLocationToSection(main) {
  if (!main) return;
  main.querySelectorAll('.section [data-targetlocation]').forEach((inner) => {
    const section = inner.closest('.section');
    if (!section || inner === section) return;
    if (!section.dataset.targetlocation) {
      section.dataset.targetlocation = inner.dataset.targetlocation;
      markTargetZone(section);
    }
    inner.removeAttribute('data-targetlocation');
    inner.removeAttribute('data-targetzone');
  });
}

/**
 * @param {Element} block
 * @returns {string}
 */
function getBlockName(block) {
  return block.dataset.blockName || block.classList[0] || '';
}

/**
 * @param {string} name
 * @returns {boolean}
 */
/** Block names that may appear in DA/Target exports with non-table row markup. */
const KNOWN_BLOCK_ROOTS = new Set([
  'columns-featured',
  'fragment',
  'form',
  'hero-adventure',
  'columns',
  'cards',
]);

function isLayoutClassName(name) {
  return !name
    || name === 'section'
    || name === 'narrow'
    || name === 'inverse'
    || name === 'secondary'
    || name === 'accent'
    || name === 'block'
    || name === 'default-content-wrapper'
    || name === 'target'
    || name === 'section-metadata'
    || name === 'richtext'
    || name.endsWith('-wrapper')
    || name.endsWith('-container')
    || name.endsWith('-track');
}

/**
 * @param {Element} el
 * @returns {boolean}
 */
function isBlockRootCandidate(el) {
  if (el.tagName !== 'DIV') return false;
  if (el.classList.contains('block')) return Boolean(getBlockName(el));

  const name = el.classList[0];
  if (!name || isLayoutClassName(name)) return false;
  if (KNOWN_BLOCK_ROOTS.has(name) && el.classList.contains(name)) return true;
  return el.classList.contains(name)
    && [...el.children].length > 0
    && [...el.children].every((child) => child.tagName === 'DIV');
}

/**
 * @param {Element} block
 * @returns {boolean}
 */
function isUnresolvedFragmentPlaceholder(block) {
  const name = getBlockName(block);
  if (name !== 'fragment') return false;
  return Boolean(block.querySelector('a[href*="/fragments/"]'));
}

function isPreDecoratedBlock(block) {
  if (isUnresolvedFragmentPlaceholder(block)) return false;
  if (block.dataset.blockStatus === 'loaded') return true;
  const name = getBlockName(block);
  if (!name) return false;
  if ([...block.classList].some((cls) => cls.startsWith(`${name}-`) && cls !== name)) {
    return true;
  }
  return Boolean(block.querySelector(`[class*="${name}-"]`));
}

/**
 * @param {Element} parent
 * @param {string} wrapperClass
 * @param {Element} block
 * @returns {boolean}
 */
function parentIsExclusiveBlockWrapper(parent, wrapperClass, block) {
  return parent.classList.contains(wrapperClass)
    && parent.childElementCount === 1
    && parent.firstElementChild === block;
}

/**
 * Ensure each injected block gets its own wrapper element. Target offers often
 * place sibling blocks under one layout shell; decorateBlock() would otherwise
 * stack *-wrapper classes on that shared parent and break max-width.
 * @param {Element} block
 */
function ensureBlockLayoutClasses(block) {
  const blockName = getBlockName(block);
  if (!blockName) return;
  block.classList.add('block');
  block.dataset.blockName = blockName;

  const wrapperClass = `${blockName}-wrapper`;
  const parent = block.parentElement;
  if (!parent) return;

  if (!parentIsExclusiveBlockWrapper(parent, wrapperClass, block)) {
    const dedicatedWrapper = document.createElement('div');
    dedicatedWrapper.classList.add(wrapperClass);
    parent.insertBefore(dedicatedWrapper, block);
    dedicatedWrapper.append(block);
  }

  const section = block.closest('.section');
  if (section) section.classList.add(`${blockName}-container`);
}

/**
 * Hoist block content out of section style shells (e.g. narrow) so featured bands
 * can use full-bleed wrappers and fragment intro copy is not capped with the form.
 * @param {Element} zone
 */
function unwrapTargetLayoutShells(zone) {
  const section = zone.classList.contains('section') ? zone : zone.closest('.section');
  if (!section) return;

  section.querySelectorAll(':scope > .narrow').forEach((shell) => {
    while (shell.firstElementChild) {
      section.insertBefore(shell.firstElementChild, shell);
    }
    shell.remove();
  });
}

/**
 * @param {Element} zone
 * @returns {Element[]}
 */
function collectZoneBlocks(zone) {
  const candidates = [...zone.querySelectorAll('div[class]')].filter(isBlockRootCandidate);
  // Prefer innermost blocks so layout shells (e.g. section style "narrow") are not
  // treated as the only block when real blocks are nested inside.
  return candidates.filter(
    (el) => !candidates.some((other) => other !== el && el.contains(other)),
  );
}

/**
 * Clears EDS decoration state so Target can re-apply offers on an existing block node.
 * @param {Element} block
 */
function resetBlockDecorationState(block) {
  delete block.dataset.blockStatus;
  block.classList.remove('block');
  delete block.dataset.blockName;
}

async function waitForTargetContent(promise) {
  let timer;
  try {
    return await Promise.race([
      promise,
      new Promise((_, reject) => {
        timer = window.setTimeout(
          () => reject(new Error('Target content decoration timed out')),
          TARGET_REVEAL_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    window.clearTimeout(timer);
  }
}

async function loadTargetBlockStyles(blockName) {
  const cssHref = getBlockStylesheetHref(blockName);
  const preload = document.querySelector(`head > link[rel="preload"][href="${cssHref}"]`);
  if (preload) {
    preload.rel = 'stylesheet';
    preload.removeAttribute('as');
  }
  await loadCSS(cssHref);
  const stylesheet = document.querySelector(`head > link[rel="stylesheet"][href="${cssHref}"]`);
  if (!stylesheet || failedTargetStylesheets.has(stylesheet)) {
    throw new Error(`Failed to load Target stylesheet: ${cssHref}`);
  }
  if (stylesheet && !stylesheet.sheet) {
    await new Promise((resolve, reject) => {
      stylesheet.addEventListener('load', resolve, { once: true });
      stylesheet.addEventListener('error', reject, { once: true });
    });
  }
}

/**
 * @param {Element} block
 * @param {{ force?: boolean }} [options]
 * @returns {Promise<void>}
 */
async function loadInjectedBlock(block, options = {}) {
  const { force = false } = options;
  const blockName = getBlockName(block);
  if (!blockName) return;

  if (!force && block.dataset.blockStatus === 'loaded') {
    await waitForTargetContent(loadTargetBlockStyles(blockName));
    return;
  }
  if (!force && block.dataset.blockStatus === 'loading') {
    let observer;
    try {
      const loaded = new Promise((resolve) => {
        observer = new MutationObserver(() => {
          if (block.dataset.blockStatus === 'loaded') resolve();
        });
        observer.observe(block, { attributes: true, attributeFilter: ['data-block-status'] });
        if (block.dataset.blockStatus === 'loaded') {
          resolve();
        }
      });
      await waitForTargetContent(Promise.all([loaded, loadTargetBlockStyles(blockName)]));
    } finally {
      observer.disconnect();
    }
    return;
  }

  if (force) {
    resetBlockDecorationState(block);
  }

  ensureBlockLayoutClasses(block);
  const preDecorated = !force && isPreDecoratedBlock(block);
  if (!preDecorated) decorateBlock(block);
  else block.dataset.blockStatus = 'loading';
  // Claim loading before yielding so the normal lazy pipeline cannot decorate the same node.
  await waitForTargetContent(Promise.all([
    loadTargetBlockStyles(blockName),
    preDecorated ? Promise.resolve() : loadSiteBlock(block),
  ]));
  if (preDecorated) block.dataset.blockStatus = 'loaded';
  replacedTargetBlocks.delete(block);
}

function invalidateZonesAfterInjection(mutations) {
  if (suppressTargetObserver) return;
  mutations.forEach((mutation) => {
    if (mutation.type !== 'childList') return;
    const { target } = mutation;
    if (!(target instanceof Element)) return;
    const zone = target.matches('[data-targetlocation]')
      ? target
      : target.closest('[data-targetlocation]');
    if (!zone) return;
    // Ignore block decorators and UI/image mutations within already loaded content.
    if (target !== zone && (!target.classList.contains('block')
      || target.dataset.blockStatus !== 'loaded' || !targetDecisionPending)) return;
    if (target !== zone) replacedTargetBlocks.add(target);
    dirtyTargetZones.add(zone);
    if (!zone.classList.contains('lcp-section')) {
      zone.classList.remove('target-ready');
      zone.classList.add('target-pending');
    }
  });
}

/**
 * @param {Element} zone
 * @returns {Promise<void>}
 */
async function decorateTargetZone(zone) {
  markTargetZone(zone);
  if (dirtyTargetZones.has(zone)) unwrapTargetLayoutShells(zone);

  const blocks = collectZoneBlocks(zone);

  if (blocks.length) {
    await Promise.all(blocks.map((block) => loadInjectedBlock(block, {
      force: replacedTargetBlocks.has(block),
    })));
    decorateIcons(zone);
    // Decode the final optimized URL, not an image the lazy pass will replace.
    optimizePictures(zone);
    const image = zone.querySelector('img');
    if (zone.classList.contains('target-pending') && image) {
      image.loading = 'eager';
      await waitForTargetContent(image.decode()).catch((error) => {
        // eslint-disable-next-line no-console
        console.warn('Target image could not be decoded', error);
      });
    }

    const blockName = getBlockName(blocks[0]);
    const section = zone.classList.contains('section') ? zone : zone.closest('.section');
    if (section && blockName) section.classList.add(`${blockName}-container`);
  }

  zone.classList.add('target-ready');
  zone.classList.remove('target-pending');
  zone.style.removeProperty('--target-zone-min-height');
  if (zone.classList.contains('section')) {
    zone.dataset.sectionStatus = 'loaded';
    zone.style.display = null;
  }
  dirtyTargetZones.delete(zone);
}

/**
 * @param {Element} main
 * @returns {Promise<void>}
 */
export async function decorateTargetInjections(main) {
  if (!main) return;

  const pending = getTargetZones(main).filter(
    (zone) => zone.classList.contains('target-pending') || dirtyTargetZones.has(zone),
  );

  if (!pending.length) return;
  await Promise.all(pending.map((zone) => decorateTargetZone(zone)));
}

/** Prevent SDK responses arriving after the page has committed its fallback. */
export function canApplyTargetPropositions() {
  return targetDecisionPending && performance.now() < targetDeadline;
}

/**
 * Reveal target sections (pairs with styles.css visibility rule).
 * @param {Element} main
 */
export function revealTargetZones(main) {
  if (!main) return;
  getTargetZones(main).forEach((zone) => {
    const section = zone.classList.contains('section') ? zone : zone.closest('.section');
    (section || zone).classList.add('target-ready');
    (section || zone).classList.remove('target-pending');
    (section || zone).style.removeProperty('--target-zone-min-height');
  });
}

/**
 * @param {Element} main
 * @returns {Promise<void>}
 */
export async function refreshTargetZones(main) {
  if (!main || targetDecisionPending) return;
  if (!targetRefreshPromise) {
    targetRefreshPromise = (async () => {
      suppressTargetObserver = true;
      try {
        await decorateTargetInjections(main);
      } catch (error) {
        // eslint-disable-next-line no-console
        console.error('Failed to decorate Target content', error);
        getTargetZones(main).filter((zone) => zone.classList.contains('target-pending'))
          .forEach((zone) => {
            const message = document.createElement('p');
            message.setAttribute('role', 'status');
            message.textContent = 'Content could not be loaded. Please refresh the page.';
            zone.replaceChildren(message);
            zone.dataset.sectionStatus = 'loaded';
            zone.style.display = null;
          });
        revealTargetZones(main);
      } finally {
        targetObserver?.takeRecords();
        suppressTargetObserver = false;
      }
    })().finally(() => {
      targetRefreshPromise = null;
    });
  }
  await targetRefreshPromise;
}

/**
 * Commit the decision (or fallback), decorate once, then reveal.
 * @param {Element} main
 * @returns {Promise<void>}
 */
export async function finalizeTargetZonesAfterApply(main) {
  if (!main) return;
  invalidateZonesAfterInjection(targetObserver?.takeRecords() || []);
  targetDecisionPending = false;
  window.clearTimeout(targetRevealTimer);
  await refreshTargetZones(main);
  targetSizeObserver?.disconnect();
}

/** @type {number|null} */
let refreshFrame = null;

/** @type {boolean} */
let martechListenerBound = false;

/**
 * @param {Element} main
 */
function scheduleTargetRefresh(main) {
  if (suppressTargetObserver || targetDecisionPending) return;
  if (refreshFrame) cancelAnimationFrame(refreshFrame);
  refreshFrame = requestAnimationFrame(() => {
    refreshFrame = null;
    refreshTargetZones(main)
      // eslint-disable-next-line no-console
      .catch((error) => console.error('Failed to refresh Target content', error));
  });
}

/**
 * @param {Element} main
 */
export function initTargetDelivery(main) {
  if (!main || targetObserver) return;

  // A failed stylesheet can still expose an empty CSSStyleSheet via link.sheet.
  document.addEventListener('error', ({ target }) => {
    if (target instanceof HTMLLinkElement) failedTargetStylesheets.add(target);
  }, true);

  targetDecisionPending = true;
  targetDeadline = performance.now() + TARGET_REVEAL_TIMEOUT_MS;
  getTargetZones(main).forEach((zone) => {
    if (!zone.classList.contains('lcp-section')) {
      zone.classList.remove('target-ready');
      zone.classList.add('target-pending');
    }
  });
  targetSizeObserver = new ResizeObserver((entries) => {
    entries.forEach(({ target, contentRect }) => {
      if (!target.classList.contains('target-pending')) return;
      const { height } = contentRect;
      const previous = parseFloat(target.style.getPropertyValue('--target-zone-min-height')) || 0;
      if (height > previous) target.style.setProperty('--target-zone-min-height', `${height}px`);
    });
  });
  getTargetZones(main).forEach((zone) => targetSizeObserver.observe(zone));

  if (!martechListenerBound) {
    window.addEventListener('martech:propositions-applied', () => {
      finalizeTargetZonesAfterApply(main)
        // eslint-disable-next-line no-console
        .catch((error) => console.error('Failed to finalize Target content', error));
    });
    martechListenerBound = true;
  }

  targetObserver = new MutationObserver((mutations) => {
    if (suppressTargetObserver) return;

    invalidateZonesAfterInjection(mutations);

    if (dirtyTargetZones.size) scheduleTargetRefresh(main);
  });

  targetObserver.observe(main, {
    subtree: true,
    childList: true,
  });

  targetRevealTimer = window.setTimeout(() => {
    // eslint-disable-next-line no-console
    console.warn('Target initialization timed out; using page content.');
    finalizeTargetZonesAfterApply(main)
      // eslint-disable-next-line no-console
      .catch((error) => console.error('Failed to reveal Target fallback', error));
  }, TARGET_REVEAL_TIMEOUT_MS);
}
