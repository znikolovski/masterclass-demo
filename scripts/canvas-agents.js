const AUTHORING_ORIGINS = [
  /^(?:[a-z0-9-]+\.)*adobe\.com$/i,
  /^(?:[a-z0-9-]+\.)*adobeaemcloud\.com$/i,
  /^(?:[a-z0-9-]+\.)*adobeio-static\.net$/i,
  /^(?:[a-z0-9-]+\.)*da\.live$/i,
  /^author\.aem\.live$/i,
];

function toHostname(value) {
  try {
    return new URL(value).hostname;
  } catch {
    return '';
  }
}

/**
 * Returns the normalized hostnames surrounding an embedded page.
 * @param {Window} win
 * @returns {string[]}
 */
export function getCanvasAncestorHostnames(win = window) {
  const origins = [...(win.location?.ancestorOrigins || [])];
  if (win.document?.referrer) origins.push(win.document.referrer);
  return [...new Set(origins.map(toHostname).filter(Boolean))];
}

/**
 * Whether this page is explicitly running inside an Experience Workspace canvas.
 * @param {Window} win
 * @returns {boolean}
 */
export function isCanvasAgentContext(win = window) {
  if (win.top === win || win.hlx?.suppressCanvasAgents) return false;
  if (/^\/eds-widgets(?:\/|$)/.test(win.location?.pathname || '')) return false;
  if (win.hlx?.canvasAgents === true) return true;

  const params = new URLSearchParams(win.location?.search || '');
  if (params.get('canvas-agents') === '1') return true;

  return getCanvasAncestorHostnames(win)
    .some((hostname) => AUTHORING_ORIGINS.some((pattern) => pattern.test(hostname)));
}
