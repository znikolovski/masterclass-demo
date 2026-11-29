import { readBlockConfig, loadCSS } from '../../scripts/aem.js';
import { kitView, refineKitProduct, PRODUCT_FIELDS } from '../product-kit/product-kit.js';
import { pushShopEvent } from '../../scripts/shop-analytics.js';

const QUERY = `query WkndOf1Promotions($query:String!,$history:[String!],
  $adventures:[String!],$skus:[String!]){
  wkndOf1Promotions(query:$query,history:$history,adventure_slugs:$adventures,
    product_skus:$skus,merchandising:true){
    promotion_id revision name kind max_price quote_expires_at saving{value currency}
    products{sku quantity cart_quantity product{${PRODUCT_FIELDS}}}
  }
}`;

function validateOffer(offer) {
  if (!offer || !/^prm_[a-f0-9]{32}$/.test(offer.promotion_id)
    || !Number.isInteger(offer.revision) || offer.revision < 1 || typeof offer.name !== 'string'
    || (offer.max_price != null && (!Number.isFinite(offer.max_price) || offer.max_price < 0))
    || !['SKU_GROUP', 'BUNDLE'].includes(offer.kind)
    || !Array.isArray(offer.products) || offer.products.length < 2 || offer.products.length > 20
    || new Set(offer.products.map((entry) => entry.sku)).size !== offer.products.length
    || offer.products.some((entry) => !/^[A-Z0-9][A-Z0-9-]{2,63}$/.test(entry.sku)
      || !Number.isInteger(entry.quantity) || entry.quantity < 1 || entry.quantity > 20
      || !Number.isInteger(entry.cart_quantity) || entry.cart_quantity < 0
      || entry.product?.sku !== entry.sku || typeof entry.product?.name !== 'string')
    || offer.saving != null || offer.quote_expires_at != null
    || (offer.kind === 'SKU_GROUP' && offer.products.some((entry) => entry.quantity !== 1))) {
    throw new Error('The shop returned an invalid contextual promotion.');
  }
}

const composition = (offer) => JSON.stringify(offer.products.map(({ sku, quantity }) => (
  [sku, quantity]
)).sort(([a], [b]) => a.localeCompare(b)));

export async function initOf1Promotions(block, {
  variables, fetchGraphQl, refineProduct, addProducts, getCart, getProductLink,
}) {
  let generation = 0;
  const retry = document.createElement('button');
  retry.type = 'button';
  retry.className = 'button secondary';
  retry.textContent = 'Refresh kit';
  const request = async () => {
    const result = await fetchGraphQl(QUERY, {
      method: 'POST', cache: 'no-cache', variables,
    });
    if (result.errors?.length) throw new Error(result.errors[0].message);
    const offers = result.data?.wkndOf1Promotions;
    if (!Array.isArray(offers) || offers.length > 1) throw new Error('The shop returned an invalid offer list.');
    offers.forEach(validateOffer);
    return offers;
  };
  const status = (text, role = 'status') => {
    const message = document.createElement('p');
    message.textContent = text;
    message.setAttribute('role', role);
    return message;
  };
  const load = async () => {
    generation += 1;
    const run = generation;
    retry.disabled = false;
    const section = block.closest('.section');
    if (section) section.hidden = false;
    block.replaceChildren(status('Finding a kit for this experience...'));
    try {
      const [offer] = await request();
      if (run !== generation) return;
      if (!offer) {
        block.replaceChildren();
        if (section) section.hidden = true;
        return;
      }
      const bundle = offer.kind === 'BUNDLE';
      const kit = kitView(offer, {
        refineProduct,
        addProducts,
        getCart,
        getProductLink,
        addAll: true,
        bundleQuantities: bundle,
        maxPrice: offer.max_price,
        heading: offer.name,
        note: 'This kit relates to your experience. Choose your options;'
          + ' any eligible discount is confirmed in your cart.',
        isCurrent: () => run === generation,
        validateAddition: async () => {
          const current = (await request()).find((item) => (
            item.promotion_id === offer.promotion_id && item.revision === offer.revision
            && item.kind === offer.kind && composition(item) === composition(offer)
            && item.max_price === offer.max_price
          ));
          if (!current) throw new Error('This kit changed or is no longer available. Refresh the kit.');
        },
        onAdded: () => pushShopEvent('shopRecsClick', {
          eventType: 'commerce.recommendations.clicks',
          data: { recommendation: { unitId: 'wknd-of1-promotions', promotionId: offer.promotion_id } },
        }),
        onWriting: (writing, uncertain) => {
          if (run === generation) retry.disabled = writing || uncertain;
        },
      });
      block.replaceChildren(kit, retry);
      pushShopEvent('shopRecsImpression', {
        eventType: 'commerce.recommendations.impressions',
        data: { recommendation: { unitId: 'wknd-of1-promotions', promotionId: offer.promotion_id } },
      });
    } catch (error) {
      if (run !== generation) return;
      block.replaceChildren(status(`Kits are unavailable. ${error.message}`, 'alert'), retry);
      // eslint-disable-next-line no-console
      console.error('OF1 contextual promotions', error);
    }
  };
  retry.addEventListener('click', load);
  await load();
  return { reload: load };
}

export default function decorate(block) {
  const config = readBlockConfig(block);
  block.classList.add('product-kit');
  loadCSS(`${window.hlx?.codeBasePath || ''}/blocks/product-kit/product-kit.css`);
  // Optional Commerce enrichment must not block the SDK's original generated response.
  const start = async () => {
    const {
      configureCommerce, initializeCommerce, CS_FETCH_GRAPHQL, getProductLink,
    } = await import('../../scripts/commerce.js');
    configureCommerce();
    const [{ events }, { getCookie }] = await Promise.all([
      import('@dropins/tools/event-bus.js'),
      import('@dropins/tools/lib.js'),
    ]);
    let controller;
    let observingCart = false;
    const cartApi = async () => {
      await initializeCommerce();
      // Initial authentication starts shopping; only later account changes invalidate the kit.
      if (!observingCart) {
        events.on('cart/authenticated', controller.reload);
        observingCart = true;
      }
      return import('@dropins/storefront-cart/api.js');
    };
    const fetchCatalog = (...args) => CS_FETCH_GRAPHQL.fetchGraphQl(...args);
    const history = JSON.parse(config.history || '[]');
    controller = await initOf1Promotions(block, {
      variables: {
        query: config.query,
        history,
        adventures: (config.adventures || '').split(',').filter(Boolean),
        skus: (config.skus || '').split(/[\s,]+/).filter(Boolean),
      },
      fetchGraphQl: fetchCatalog,
      refineProduct: (sku, values) => refineKitProduct(fetchCatalog, sku, values),
      addProducts: async (selections) => (await cartApi()).addProductsToCart(selections),
      getCart: async () => {
        const cart = await cartApi();
        const id = cart.getCartDataFromCache()?.id || getCookie('DROPIN__CART__CART-ID');
        return id || getCookie('auth_dropin_user_token') ? cart.getCartData() : null;
      },
      getProductLink,
    });
  };
  start().catch((error) => {
    const message = document.createElement('p');
    message.textContent = `Kits are unavailable. ${error.message}`;
    message.setAttribute('role', 'alert');
    block.replaceChildren(message);
    // eslint-disable-next-line no-console
    console.error('OF1 promotion initialization', error);
  });
}
