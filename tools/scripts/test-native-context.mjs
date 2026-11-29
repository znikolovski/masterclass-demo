/* eslint-env node */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

function inlineModule(source) {
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

async function sourceModule(path, imports = {}) {
  let source = await readFile(new URL(path, import.meta.url), 'utf8');
  Object.entries(imports).forEach(([specifier, replacement]) => {
    source = source.replaceAll(`'${specifier}'`, `'${replacement}'`);
  });
  return import(inlineModule(source));
}

const nativeSource = await readFile(new URL('../../scripts/native-context.js', import.meta.url), 'utf8');
const personURL = inlineModule(await readFile(new URL('../../scripts/person-binding.js', import.meta.url), 'utf8'));
const customerSource = await readFile(new URL('../../scripts/customer-identity.js', import.meta.url), 'utf8');
const customerURL = inlineModule(customerSource.replace("'./person-binding.js'", `'${personURL}'`));
const nativeURL = inlineModule(nativeSource
  .replace("'./customer-identity.js'", `'${customerURL}'`)
  .replace("'./person-binding.js'", `'${personURL}'`));
const native = await import(nativeURL);
const customer = await import(customerURL);
global.window = { location: { origin: 'https://wknd-adventures.run.place' } };
assert.equal(native.getNativeContext(), null);
assert.equal(native.applyNativeContext({}), true);
const standaloneLegacy = {
  xdm: { identityMap: { wkndCustomerId: [{ id: 'legacy-account' }], ECID: [{ id: 'existing-device' }] } },
};
native.applyNativeContext(standaloneLegacy);
assert.deepEqual(standaloneLegacy.xdm.identityMap, { ECID: [{ id: 'existing-device' }] });
window.wkndNativeContext = { collect: false, personalize: false };
assert.equal(native.applyNativeContext({}), false);
window.wkndNativeContext = {
  collect: true,
  personalize: false,
  identity: { namespace: 'wkndCustomerId', id: 'opaque-account' },
};
const event = {};
assert.equal(native.applyNativeContext(event), true);
assert.deepEqual(event, {});
window.location.origin = 'https://unrelated.example';
assert.equal(native.getNativeContext(), null);
window.location.origin = 'https://wknd-adventures.run.place';
window.wkndNativeContext = { collect: 'yes', personalize: true };
assert.equal(native.getNativeContext(), null);

customer.updateCustomerIdentity({ sub: 'account' });
const configured = {};
customer.applyCustomerIdentity(configured);
assert.deepEqual(configured, {});
const pendingIdentity = {
  xdm: { identityMap: { wkndCustomerId: [{ id: 'legacy-account' }], ECID: [{ id: 'existing-device' }] } },
};
customer.applyCustomerIdentity(pendingIdentity);
assert.deepEqual(pendingIdentity.xdm.identityMap, { ECID: [{ id: 'existing-device' }] });
customer.updateCustomerIdentity(null);
const signedOut = {};
customer.applyCustomerIdentity(signedOut);
assert.deepEqual(signedOut, {});
await customer.restoreCustomerIdentity(async () => ({
  sub: 'restored-account', email: 'not-for-analytics@example.invalid', accessToken: 'not-for-analytics',
}));
const restored = {};
customer.applyCustomerIdentity(restored);
assert.deepEqual(restored, {});

[{}, { sub: '' }, { sub: 123 }, { sub: 'x'.repeat(257) }].forEach((profile) => {
  customer.updateCustomerIdentity(profile);
  const invalid = {};
  customer.applyCustomerIdentity(invalid);
  assert.deepEqual(invalid, {});
});

async function verifyLateProfileCannotReplaceIdentity(nextProfile) {
  let finish;
  const pending = customer.restoreCustomerIdentity(() => new Promise((resolve) => {
    finish = resolve;
  }));
  customer.updateCustomerIdentity(nextProfile);
  finish({ sub: 'old-account' });
  await pending;
  const current = {};
  customer.applyCustomerIdentity(current);
  assert.deepEqual(current, {});
}
await verifyLateProfileCannotReplaceIdentity(null);
await verifyLateProfileCannotReplaceIdentity({ sub: 'new-account' });

await assert.rejects(customer.restoreCustomerIdentity(async () => {
  throw new Error('Profile unavailable');
}), /Profile unavailable/);
const unavailable = {};
customer.applyCustomerIdentity(unavailable);
assert.deepEqual(unavailable, {});

global.profileLoads = 0;
global.document = { cookie: 'auth_dropin_user_token=test-token' };
const shop = await sourceModule('../../scripts/shop-auth.js', {
  './wknd-auth.js': inlineModule(`
    export function configureAuth() {}
    export async function getAccessToken() { throw new Error('Unexpected token refresh'); }
    export async function getUserProfile() {
      globalThis.profileLoads += 1;
      if (globalThis.profileGate) await globalThis.profileGate;
      return { sub: 'cookie-account' };
    }
    export function hasSignedInBefore() { return false; }
    export async function restoreSession() { throw new Error('Unexpected session refresh'); }
    export async function signIn() {}
    export async function signOut() {}
  `),
  './commerce-config.js': inlineModule('export const SHOP_AUTH_CONFIG_URL = "https://auth.example.invalid/config";'),
  './account-state.js': inlineModule(`
    export const ACCOUNT_PATH = '/account';
    export function clearAccountState() {}
    export function setAccountState() {}
  `),
  './shop-analytics.js': inlineModule('export function pushShopEvent() {}'),
  './customer-identity.js': customerURL,
  './person-binding.js': personURL,
});
assert.equal(await shop.restoreShopSession(), true);
assert.equal(global.profileLoads, 1);
const cookieAccount = {};
customer.applyCustomerIdentity(cookieAccount);
assert.deepEqual(cookieAccount, {});
customer.updateCustomerIdentity(null);
assert.equal(shop.syncShopSession(), true);
await new Promise(setImmediate);
assert.equal(global.profileLoads, 2);
const backgroundAccount = {};
customer.applyCustomerIdentity(backgroundAccount);
assert.deepEqual(backgroundAccount, {});

let releaseProfile;
global.profileGate = new Promise((resolve) => { releaseProfile = resolve; });
let sessionReady = false;
const restoredSession = Promise.resolve(shop.syncShopSession({ waitForRestore: true }))
  .then(() => { sessionReady = true; });
await new Promise(setImmediate);
assert.equal(sessionReady, false, 'Commerce must wait for pending session restoration.');
releaseProfile();
await restoredSession;
assert.equal(sessionReady, true);
delete global.profileGate;
document.cookie = '';
const previousProfileLoads = global.profileLoads;
assert.equal(await shop.syncShopSession({ waitForRestore: true }), false);
assert.equal(global.profileLoads, previousProfileLoads, 'Anonymous initialization must not refresh auth.');
document.cookie = 'auth_dropin_user_token=test-token';

let releaseInitialization;
global.initializationSteps = [];
global.initializationGate = new Promise((resolve) => { releaseInitialization = resolve; });
global.initializationToken = '';
window.location.pathname = '/of1';
const commerceInitializers = await sourceModule('../../scripts/initializers/index.js', {
  '@dropins/tools/event-bus.js': inlineModule('export const events = { on() {} };'),
  '@dropins/tools/lib.js': inlineModule(`
    export function getCookie() { return globalThis.initializationToken; }
  `),
  '../commerce-utils.js': inlineModule(`
    export const CORE_FETCH_GRAPHQL = {
      setFetchGraphQlHeader() { globalThis.initializationSteps.push('authorized'); },
      removeFetchGraphQlHeader() { globalThis.initializationSteps.push('anonymous'); },
    };
  `),
  '../shop-auth.js': inlineModule(`
    export function syncShopSession({ waitForRestore = false } = {}) {
      globalThis.initializationSteps.push('restoring');
      const restoration = globalThis.initializationGate.then(() => {
        globalThis.initializationToken = 'restored-token';
        globalThis.initializationSteps.push('restored');
        return true;
      });
      return waitForRestore ? restoration : false;
    }
  `),
  '../shop-analytics.js': inlineModule('export function startShopAnalytics() {}'),
  '../commerce-config.js': inlineModule('export const SHOP_PATHS = { cart: "/shop/cart" };'),
  './auth.js': inlineModule('globalThis.initializationSteps.push("auth-ready");'),
  './cart.js': inlineModule('globalThis.initializationSteps.push("cart-ready");'),
});
const initialization = commerceInitializers.default();
await new Promise(setImmediate);
assert.deepEqual(global.initializationSteps, ['restoring']);
releaseInitialization();
await initialization;
assert.deepEqual(global.initializationSteps, [
  'restoring', 'restored', 'authorized', 'auth-ready', 'cart-ready',
]);
delete global.initializationGate;
delete global.initializationSteps;
delete global.initializationToken;

const { WEB_SDK_CONFIG } = await sourceModule('../../scripts/martech-config.js', {
  './analytics-page.js': inlineModule(`
    export function mapPageToAnalytics() { return true; }
    export function isAemProductionHost() { return false; }
  `),
  './native-context.js': nativeURL,
  './customer-identity.js': customerURL,
});
customer.updateCustomerIdentity({ sub: 'browser-account' });
delete window.wkndNativeContext;
const standalone = {};
assert.equal(WEB_SDK_CONFIG.onBeforeEventSend(standalone), true);
assert.deepEqual(standalone, {});
window.wkndNativeContext = { collect: true, personalize: true };
const anonymousNative = {};
assert.equal(WEB_SDK_CONFIG.onBeforeEventSend(anonymousNative), true);
assert.deepEqual(anonymousNative, {});
window.wkndNativeContext.identity = { namespace: 'wkndCustomerId', id: 'native-account' };
const signedInNative = {};
assert.equal(WEB_SDK_CONFIG.onBeforeEventSend(signedInNative), true);
assert.deepEqual(signedInNative, {});
const legacyNative = {
  xdm: { identityMap: { wkndCustomerId: [{ id: 'legacy-native' }], ECID: [{ id: 'existing-device' }] } },
};
assert.equal(WEB_SDK_CONFIG.onBeforeEventSend(legacyNative), true);
assert.deepEqual(legacyNative.xdm.identityMap, { ECID: [{ id: 'existing-device' }] });
window.wkndNativeContext = { collect: false, personalize: false };
assert.equal(WEB_SDK_CONFIG.onBeforeEventSend({}), false);

const enabledCustomerURL = inlineModule(customerSource
  .replace('serverBindingEnabled: false', 'serverBindingEnabled: true')
  .replace("'./person-binding.js'", `'${personURL}'`));
const enabledNative = await import(inlineModule(nativeSource
  .replace("'./customer-identity.js'", `'${enabledCustomerURL}'`)
  .replace("'./person-binding.js'", `'${personURL}'`)));
const person = await import(personURL);
const issued = Date.now();
const alias = `wpa_${'a'.repeat(32)}`;
const approvedResponse = await person.requestPersonBinding('person-binding', {
  getToken: async () => 'test-shopper-bearer',
  fetchImpl: async () => ({
    ok: true,
    json: async () => ({
      apiVersion: 'wknd.person-binding/v1',
      purpose: 'idLinkage',
      status: 'ok',
      consent: 'granted',
      environment: 'production',
      evidence: false,
      financialAuthorization: false,
      semanticAllowlist: [],
      binding: {
        source: 'server-issued',
        purpose: 'idLinkage',
        personAlias: alias,
        environment: 'production',
        runtimeNamespace: '28538-wkndcommerce',
        orgId: '28260E2056581D3B7F000101@AdobeOrg',
        dpid: '1547309',
        namespace: 'wkndCustomerId',
        issuer: 'https://28538-wkndcommerce.adobeioruntime.net/api/v1/web/commerce/target-diagnostic',
        consentGeneration: '12345678-1234-4234-8234-123456789012',
        issuedAt: new Date(issued).toISOString(),
        expiresAt: new Date(issued + 300000).toISOString(),
        freshnessMs: 300000,
      },
    }),
  }),
});
delete window.wkndNativeContext;
const approvedStandalone = {
  xdm: { identityMap: { wkndCustomerId: [{ id: 'legacy-account' }], ECID: [{ id: 'existing-device' }] } },
};
assert.equal(enabledNative.applyNativeContext(approvedStandalone), true);
assert.deepEqual(approvedStandalone.xdm.identityMap, {
  ECID: [{ id: 'existing-device' }],
  wkndCustomerId: [{ id: alias, authenticatedState: 'authenticated', primary: true }],
});
window.wkndNativeContext = { collect: true, personalize: true };
const separateNativeAccount = {
  xdm: { identityMap: { wkndCustomerId: [{ id: 'legacy-native' }] } },
};
enabledNative.applyNativeContext(separateNativeAccount);
assert.deepEqual(separateNativeAccount.xdm.identityMap, {});
const nativeAlias = `wpa_${'b'.repeat(32)}`;
window.wkndNativeContext.personBinding = {
  ...approvedResponse,
  binding: {
    ...approvedResponse.binding,
    personAlias: nativeAlias,
    consentGeneration: '12345678-1234-4234-8234-123456789013',
  },
};
const linkedNative = {
  xdm: { identityMap: { wkndCustomerId: [{ id: 'legacy-native' }], ECID: [{ id: 'existing-device' }] } },
};
enabledNative.applyNativeContext(linkedNative);
assert.deepEqual(linkedNative.xdm.identityMap, {
  ECID: [{ id: 'existing-device' }],
  wkndCustomerId: [{ id: nativeAlias, authenticatedState: 'authenticated', primary: true }],
});
window.wkndNativeContext.personalize = false;
const optedOutNative = { xdm: { identityMap: { wkndCustomerId: [{ id: nativeAlias }] } } };
enabledNative.applyNativeContext(optedOutNative);
assert.deepEqual(optedOutNative.xdm.identityMap, {});
window.wkndNativeContext.personalize = true;
window.wkndNativeContext.personBinding = null;
const retiredNative = { xdm: { identityMap: { wkndCustomerId: [{ id: nativeAlias }] } } };
enabledNative.applyNativeContext(retiredNative);
assert.deepEqual(retiredNative.xdm.identityMap, {});
window.wkndNativeContext = { collect: 'yes', personalize: true, personBinding: approvedResponse };
const malformedNative = { xdm: { identityMap: { wkndCustomerId: [{ id: 'legacy-native' }] } } };
assert.equal(enabledNative.applyNativeContext(malformedNative), false);
assert.deepEqual(malformedNative.xdm.identityMap, {});
person.clearPersonBinding();
console.log('Native collection consent and unverified customer identity suppression passed.'); // eslint-disable-line no-console
