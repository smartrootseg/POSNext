import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { test } from "node:test";
import vm from "node:vm";
import { quotePromotionCart } from "../src/utils/pos_promotion_checkout.mjs";

// Exercise Vue's real post-flush watcher, debounce and queue, not only the quote.
const require = createRequire(import.meta.url);
const { ref, computed, watch, nextTick, effectScope, reactive } = require(process.env.AVENUE88_TEST_VUE || "vue");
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
  const shiftStore = reactive({ currentProfile: { custom_avenue88_promotions_enabled: enabled } });
  const unmountCallbacks = [];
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
    calculatingPromotions: ref(false), checkoutPromotionQuote: ref(null), promotionCalculationError: ref(""),
    onUnmounted: fn => unmountCallbacks.push(fn),
    itemStore: { allItems: [] }, offlineStore: reactive({ isOffline: offline }), session: { user: "cashier" },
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
  scope.run(() => vm.runInContext(section(saleSource, "function promotionCartSignature()", "async function handleProceedToPayment()"), context));
  return { context, invoiceItems, shiftStore, errors, bundle,
    total: () => invoiceItems.value.reduce((sum, item) => sum + item.amount, 0),
    async settle() { await nextTick(); await sleep(420); await nextTick(); },
    cleanup() { unmountCallbacks.forEach(fn => fn()); context.debouncedProcessOffers.cancel(); scope.stop(); },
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


test("adding the first item automatically calculates its percentage discount", async () => {
  const f = fixture();
  try {
    await f.settle();
    assert.equal(f.total(), 1996);
    assert.equal(f.context.calculatingPromotions.value, false);
    assert.equal(f.context.checkoutPromotionQuote.value.savings, 49900);
  } finally { f.cleanup(); }
});

test("automatic quantity changes select Buy Get then restore percentage below its threshold", async () => {
  const f = fixture();
  try {
    await f.settle();
    const line = f.invoiceItems.value[0];
    line.quantity = 3; f.context.recalculateItem(line);
    await nextTick();
    assert.equal(f.context.checkoutPromotionQuote.value, null);
    assert.equal(f.total(), 7485); // Old fixed discount cleared while a fresh quote is pending.
    await f.settle();
    assert.equal(f.total(), 2495);
    line.quantity = 2; f.context.recalculateItem(line);
    await f.settle();
    assert.equal(f.total(), 3992);
  } finally { f.cleanup(); }
});

test("adding and removing different priced items recalculates the best deal automatically", async () => {
  const f = fixture({ prices: [2495, 1995, 2250] });
  try {
    const [first, second, third] = f.invoiceItems.value;
    f.invoiceItems.value = [first];
    await f.settle();
    assert.equal(f.total(), 1996);
    f.invoiceItems.value.push(second, third);
    await f.settle();
    assert.equal(f.total(), 2495);
    f.invoiceItems.value.pop();
    await f.settle();
    assert.equal(f.total(), 3592);
    f.invoiceItems.value = [];
    await f.settle();
    assert.equal(f.total(), 0);
    assert.equal(f.context.checkoutPromotionQuote.value, null);
    assert.equal(f.context.calculatingPromotions.value, false);
  } finally { f.cleanup(); }
});

test("automatic offline pricing uses cached rules without making any network request", async () => {
  const f = fixture({ offline: true });
  try {
    f.context.refreshPromotionCatalog = () => { throw Error("Network must not be used offline"); };
    await f.settle();
    assert.equal(f.total(), 1996);
    f.invoiceItems.value[0].quantity = 3;
    await f.settle();
    assert.equal(f.total(), 2495);
    f.invoiceItems.value[0].quantity = 2;
    await f.settle();
    assert.equal(f.total(), 3992);
    assert.equal(f.errors.length, 0);
    assert.equal(f.context.promotionCalculationError.value, "");
  } finally { f.cleanup(); }
});

test("a late response cannot publish an obsolete quote after a rapid quantity edit", async () => {
  const f = fixture();
  try {
    const releases = [];
    f.context.refreshPromotionCatalog = () => new Promise(resolve => releases.push(() => resolve(f.bundle)));
    await sleep(180);
    assert.equal(releases.length, 1);
    f.invoiceItems.value[0].quantity = 3;
    await nextTick(); await sleep(180);
    assert.equal(releases.length, 2);
    releases[0]();
    await nextTick(); await sleep(0);
    assert.equal(f.context.checkoutPromotionQuote.value, null);
    assert.equal(f.context.calculatingPromotions.value, true);
    releases[1]();
    await f.settle();
    assert.equal(f.total(), 2495);
    assert.equal(f.errors.length, 0);
  } finally { f.cleanup(); }
});

test("missing offline promotion data reports an error instead of retaining a stale discount", async () => {
  const f = fixture({ offline: true });
  try {
    await f.settle();
    f.context.readPromotionCatalog = async () => null;
    f.invoiceItems.value[0].quantity = 3;
    await f.settle();
    assert.equal(f.total(), 7485);
    assert.equal(f.context.checkoutPromotionQuote.value, null);
    assert.match(f.context.promotionCalculationError.value, /Sync promotion data/);
    assert.equal(f.context.calculatingPromotions.value, false);
    assert.equal(f.errors.length, 0); // Automatic failures are inline, without repeated toasts.
  } finally { f.cleanup(); }
});

test("clearing the cart while a quote is pending prevents its late result from restoring a discount", async () => {
  const f = fixture();
  try {
    let finish;
    f.context.refreshPromotionCatalog = () => new Promise(resolve => { finish = resolve; });
    await sleep(180);
    assert.equal(typeof finish, "function");
    f.invoiceItems.value = [];
    await nextTick();
    finish(f.bundle);
    await f.settle();
    assert.equal(f.total(), 0);
    assert.equal(f.context.checkoutPromotionQuote.value, null);
    assert.equal(f.context.calculatingPromotions.value, false);
  } finally { f.cleanup(); }
});

const paymentSource = readFileSync(new URL("../src/components/sale/PaymentDialog.vue", import.meta.url), "utf8");
const summaryContext = vm.createContext({});
vm.runInContext(section(paymentSource, "function summaryItemQuantity(item)", "function formatCurrency(amount)"), summaryContext);

for (const offline of [false, true]) {
  test(`payment summary preserves free lines and matches the ${offline ? "offline" : "online"} mixed-basket quote`, async () => {
    const f = fixture({ offline, prices: [2495, 1995, 2250] });
    try {
      await f.settle();
      const rows = f.invoiceItems.value;
      assert.equal(rows.reduce((sum, row) => sum + summaryContext.summaryItemAmount(row), 0), f.total());
      assert.equal(f.total(), 2495);
      assert.equal(rows.filter(row => row.amount === 0).length, 2);
      for (const row of rows.filter(row => row.amount === 0)) {
        assert.ok(row.price_list_rate > 0);
        assert.equal(summaryContext.summaryItemRate(row), 0);
        assert.equal(summaryContext.summaryItemAmount(row), 0);
      }
    } finally { f.cleanup(); }
  });
}

test("payment summary handles explicit zero, discounted quantities, returns and missing legacy values", () => {
  for (const [row, rate, amount] of [
    [{ qty: 1, rate: 0, price_list_rate: 1995 }, 0, 0],
    [{ quantity: 1, amount: 0, rate: 1995, price_list_rate: 1995 }, 0, 0],
    [{ quantity: 2, amount: 2495, rate: 2495 }, 1247.5, 2495],
    [{ qty: -1, amount: -2495, rate: 2495 }, 2495, -2495],
    [{ qty: 2, price_list_rate: 300 }, 300, 600],
    [{ qty: 0, quantity: 3, rate: 300 }, 300, 0],
  ]) {
    assert.equal(summaryContext.summaryItemRate(row), rate);
    assert.equal(summaryContext.summaryItemAmount(row), amount);
  }
});
