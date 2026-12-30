import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import { quotePromotionCart } from "../src/utils/pos_promotion_checkout.mjs";

// Exercise Vue's real post-flush watcher, debounce and queue, not only the quote.
const require = createRequire(import.meta.url);
const { ref, computed, watch, nextTick, effectScope } = require(process.env.AVENUE88_TEST_VUE || "vue");
const cartSource = readFileSync(new URL("../src/stores/posCart.js", import.meta.url), "utf8");
const saleSource = readFileSync(new URL("../src/pages/POSSale.vue", import.meta.url), "utf8");
const invoiceSource = readFileSync(new URL("../src/composables/useInvoice.js", import.meta.url), "utf8");
function section(source, from, to) {
  const start = source.indexOf(from);
  const end = source.indexOf(to, start + from.length);
  assert.ok(start >= 0 && end > start, "production source section exists");
  return source.slice(start, end);
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function fixture({ offline = false, enabled = true, prices = [2495], qty = 1 } = {}) {
  const scope = effectScope();
  const profile = "Testing";
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: "Africa/Cairo" }).format(new Date());
  const invoiceItems = ref(prices.map((price, i) => ({
    item_code: "SKU" + i, quantity: qty, uom: "Unit", price_list_rate: price, rate: price,
    discount_percentage: 0, discount_amount: 0, amount: price * qty,
  })));
  const shiftStore = { currentProfile: { custom_avenue88_promotions_enabled: enabled } };
  const errors = [];
  const bundle = {
    configuration: { profile, timeZone: "Africa/Cairo", siteDate: date, validDays: 1, promotions: [
      { id: "buy1get2", type: "buy_get", enabled: true, profiles: [profile],
        startDate: date, endDate: date, buyQuantity: 1, getQuantity: 2, buyFilters: [], getFilters: [] },
      { id: "twenty", type: "percentage", enabled: true, profiles: [profile],
        startDate: date, endDate: date, basisPoints: 2000, filters: [] },
    ] },
    catalog: Object.fromEntries(prices.map((price, i) => ["SKU" + i,
      { uom: "Unit", basePrice: Math.round(price * 100), facts: {} }])),
  };
  const context = vm.createContext({
    console, setTimeout, clearTimeout, AbortController, Date, Intl,
    ref, computed, watch, invoiceItems, shiftStore,
    customer: ref("Customer"), posProfile: ref(profile), appliedOffers: ref([]),
    subtotal: computed(() => invoiceItems.value.reduce((sum, item) => sum + item.amount, 0)),
    offerHeaderDiscount: ref(0), offerProcessingState: ref({ lastCartHash: "", retryCount: 0 }),
    usePOSShiftStore: () => shiftStore,
    offersStore: { hasFetched: true, allEligibleOffers: [], ensureOffersFetched: async () => {} },
    syncOneTimeContextForCurrentCustomer: async () => {}, refreshFriendsAndFamilyEligibility: async () => {},
    syncOfferSnapshot() {}, processFreeItems() {}, applyHeaderDiscountFromServer() {},
    evaluateFriendsAndFamilyOnly: async () => {}, applyOffersOffline() {},
    hasPricingRules: rules => Array.isArray(rules) ? rules.length > 0 : Boolean(rules),
    isFnfLine: () => false, dropPromotionUnderCoupon: () => false,
    COUPON_DISCOUNT_SOURCE: "coupon", offlineState: { isOffline: offline },
    roundCurrency: value => Math.round(value * 100) / 100, fnfLockedDiscountAmount: () => null,
    calculateTotalTaxRate: () => 0, taxInclusive: ref(false), rebuildIncrementalCache() {},
    calculatingPromotions: ref(false), checkoutPromotionQuote: ref(null),
    itemStore: { allItems: [] }, offlineStore: { isOffline: offline }, session: { user: "cashier" },
    refreshPromotionCatalog: async () => bundle, readPromotionCatalog: async () => bundle,
    quotePromotionCart, showError: message => errors.push(message), __: message => message,
  });
  const functions = [
    section(cartSource, "function createAsyncQueue()", '\nexport const usePOSCartStore'),
    "let cartGeneration = 0; const offerQueue = createAsyncQueue();",
    section(invoiceSource, "\tfunction recalculateItem(", "\n\t/**\n\t * Compute the rate"),
    section(cartSource, "\tfunction generateCartHash()", "\n\t// Toast composable"),
    section(cartSource, "\tfunction isPromotionDiscountSource(", "\n\tasync function removeOffer("),
    section(cartSource, "\tasync function processOffersInternal(", "\n\t/**\n\t * Triggers offer processing"),
    section(cartSource, "\tfunction triggerOfferProcessing(", "\n\t/**\n\t * Force refresh offers"),
    section(cartSource, "\tfunction getDynamicDebounceDelay()", "\n\t// Re-check a scoped coupon"),
  ].join("\n");
  scope.run(() => vm.runInContext(functions, context));
  const cartStore = {
    get posProfile() { return context.posProfile.value; },
    get invoiceItems() { return invoiceItems.value; },
    recalculateItem: context.recalculateItem, rebuildIncrementalCache() {},
    cancelPendingOfferProcessing() { context.debouncedProcessOffers.cancel(); vm.runInContext("offerQueue.cancel()", context); },
  };
  context.cartStore = cartStore;
  vm.runInContext(section(saleSource, "function promotionCartSignature()", "async function handleProceedToPayment()"), context);
  return { context, invoiceItems, shiftStore, errors, bundle,
    total: () => invoiceItems.value.reduce((sum, item) => sum + item.amount, 0),
    async settle() { await nextTick(); await sleep(420); await nextTick(); },
    cleanup() { context.debouncedProcessOffers.cancel(); scope.stop(); },
  };
}

test("Calculate promotions keeps the 20% preview after the real background watcher runs", async () => {
  const f = fixture();
  try {
    assert.equal(await f.context.calculateCartPromotions(), true);
    assert.equal(f.total(), 1996);
    await f.settle();
    assert.equal(f.total(), 1996);
    assert.equal(f.invoiceItems.value[0].discount_amount, 499);
    assert.equal(f.errors.length, 0);
  } finally { f.cleanup(); }
});

test("offline mixed-price Buy 1 Get 2 stays at the highest price after queued processing", async () => {
  const f = fixture({ offline: true, prices: [2495, 1995, 2250] });
  try {
    await f.context.calculateCartPromotions();
    assert.equal(f.total(), 2495);
    await f.settle();
    assert.equal(f.total(), 2495);
    assert.equal(f.context.checkoutPromotionQuote.value.savings, 424500);
  } finally { f.cleanup(); }
});

test("repeat calculation and quantity changes keep the newly selected best deal", async () => {
  const f = fixture({ qty: 3 });
  try {
    await f.context.calculateCartPromotions(); await f.settle();
    assert.equal(f.total(), 2495);
    await f.context.calculateCartPromotions(); await f.settle();
    assert.equal(f.total(), 2495);
    f.invoiceItems.value[0].quantity = 2;
    await f.context.calculateCartPromotions(); await f.settle();
    assert.equal(f.total(), 3992);
  } finally { f.cleanup(); }
});

test("a legacy request already awaiting the catalog cannot clear a newer Avenue88 quote", async () => {
  const f = fixture({ enabled: false });
  try {
    let release;
    f.context.offersStore.ensureOffersFetched = () => new Promise(resolve => { release = resolve; });
    f.context.triggerOfferProcessing(true);
    assert.equal(typeof release, "function");
    f.shiftStore.currentProfile.custom_avenue88_promotions_enabled = true;
    await f.context.calculateCartPromotions();
    release();
    await f.settle();
    assert.equal(f.total(), 1996);
  } finally { f.cleanup(); }
});

test("profiles without Avenue88 retain normal orphaned-offer cleanup", async () => {
  const f = fixture({ enabled: false });
  try {
    const line = f.invoiceItems.value[0];
    line.discount_amount = 499; line.discount_source = "auto_discount";
    f.context.recalculateItem(line);
    assert.equal(f.total(), 1996);
    await f.settle();
    assert.equal(f.total(), 2495);
    assert.equal(line.discount_source, "");
  } finally { f.cleanup(); }
});

test("switching to Avenue88 while eligibility is pending prevents legacy cleanup", async () => {
  const f = fixture({ enabled: false });
  try {
    let release;
    f.context.syncOneTimeContextForCurrentCustomer = () => new Promise(resolve => { release = resolve; });
    const pending = f.context.processOffersInternal();
    await sleep(0);
    assert.equal(typeof release, "function");
    f.shiftStore.currentProfile.custom_avenue88_promotions_enabled = true;
    const line = f.invoiceItems.value[0];
    line.discount_amount = 499; line.discount_source = "auto_discount";
    f.context.recalculateItem(line);
    release(); await pending; await f.settle();
    assert.equal(f.total(), 1996);
  } finally { f.cleanup(); }
});
