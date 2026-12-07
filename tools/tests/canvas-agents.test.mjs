import assert from 'node:assert/strict';
import test from 'node:test';

import {
  getCanvasAncestorHostnames,
  isCanvasAgentContext,
} from '../../scripts/canvas-agents.js';

function frame({
  pathname = '/',
  search = '',
  referrer = '',
  ancestorOrigins = [],
  hlx = {},
} = {}) {
  const win = {
    document: { referrer },
    hlx,
    location: { ancestorOrigins, pathname, search },
  };
  win.top = {};
  return win;
}

test('does not enable canvas agents in a standalone page', () => {
  const win = frame({ hlx: { canvasAgents: true } });
  win.top = win;
  assert.equal(isCanvasAgentContext(win), false);
});

test('does not enable canvas agents for generic third-party iframes', () => {
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://chatgpt.com/widget' })), false);
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://claudemcpcontent.com/widget' })), false);
});

test('does not enable canvas agents for LLM widget pages', () => {
  const win = frame({
    pathname: '/eds-widgets/discover-adventures-demo',
    referrer: 'https://experience.adobe.com/',
  });
  assert.equal(isCanvasAgentContext(win), false);
});

test('does not enable canvas agents for the aem-embed widget runtime', () => {
  const win = frame({
    referrer: 'https://experience.adobe.com/',
    hlx: { suppressCanvasAgents: true },
  });
  assert.equal(isCanvasAgentContext(win), false);
});

test('enables canvas agents for known Adobe authoring ancestors', () => {
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://da.live/edit' })), true);
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://experience.adobe.com/' })), true);
  assert.equal(isCanvasAgentContext(frame({
    ancestorOrigins: ['https://author-p123-e456.adobeaemcloud.com'],
  })), true);
});

test('enables canvas agents in Experience Workspace on author.aem.live', () => {
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://author.aem.live/#/znikolovski/masterclass-demo/community' })), true);
  assert.equal(isCanvasAgentContext(frame({ ancestorOrigins: ['https://author.aem.live'] })), true);
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://main--site--org.aem.live/' })), false);
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://author.aem.live.example.com/' })), false);
});

test('rejects lookalike authoring hostnames', () => {
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://da.live.example.com/' })), false);
  assert.equal(isCanvasAgentContext(frame({ referrer: 'https://experience.adobe.com.example.com/' })), false);
});

test('supports explicit local canvas opt-in', () => {
  assert.equal(isCanvasAgentContext(frame({ hlx: { canvasAgents: true } })), true);
  assert.equal(isCanvasAgentContext(frame({ search: '?canvas-agents=1' })), true);
});

test('deduplicates normalized ancestor origins', () => {
  const win = frame({
    referrer: 'https://da.live/edit',
    ancestorOrigins: ['https://da.live', 'invalid'],
  });
  assert.deepEqual(getCanvasAncestorHostnames(win), ['da.live']);
});
