import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { quotePromotionCart } from '../src/utils/pos_promotion_checkout.mjs'

const source = readFileSync(new URL('../src/pages/POSSale.vue', import.meta.url), 'utf8')
const helpers = source.slice(source.indexOf('function promotionCartSignature()'), source.indexOf('async function handleProceedToPayment()'))

function fixture(group = 'Sweatshirt') {
  const profile = 'Testing'
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Africa/Cairo' }).format(new Date())
  const filters = ['Pant', 'Jeans'].map(value => ({ field: 'item_group', value, exclude: true }))
  const bundle = {
    configuration: { profile, timeZone: 'Africa/Cairo', siteDate: date, validDays: 1, promotions: [{
      id: 'buy1get2', type: 'buy_get', enabled: true, profiles: [profile], startDate: date, endDate: date,
      buyQuantity: 1, getQuantity: 2, buyFilters: filters, getFilters: filters,
    }] },
    catalog: { SKU: { uom: 'Unit', basePrice: 165000, facts: { item_group: group } } },
  }
  const item = { item_code: 'SKU', quantity: 3, uom: 'Unit', price_list_rate: 1650, rate: 1650 }
  const errors = []
  const cartStore = { posProfile: profile, invoiceItems: [item], recalculateItem(line) {
    line.amount = line.quantity * line.price_list_rate - line.discount_amount
  }, rebuildIncrementalCache() {} }
  const context = vm.createContext({ cartStore, calculatingPromotions: { value: false }, checkoutPromotionQuote: { value: null },
    shiftStore: { currentProfile: { custom_avenue88_promotions_enabled: true } },
    itemStore: { allItems: [] }, offlineStore: { isOffline: false }, session: { user: 'test' },
    refreshPromotionCatalog: async () => bundle, readPromotionCatalog: async () => bundle,
    quotePromotionCart, showError: message => errors.push(message), __: message => message,
  })
  vm.runInContext(helpers, context)
  return { context, item, errors, bundle }
}

test('cart preview applies Buy 1 Get 2, is repeatable, and clears discounts below threshold', async () => {
  const { context, item } = fixture()
  assert.equal(await context.calculateCartPromotions(), true)
  assert.equal(item.discount_amount, 3300)
  assert.equal(item.amount, 1650)
  assert.equal(item.discount_source, "auto_discount")
  assert.equal(await context.calculateCartPromotions(), true)
  assert.equal(item.discount_amount, 3300)
  item.quantity = 2
  await context.calculateCartPromotions()
  assert.equal(item.discount_amount, 0)
  assert.equal(item.amount, 3300)
  assert.equal(item.discount_source, "")
})

for (const group of ['Pant', 'Jeans']) test(`${group} stays excluded`, async () => {
  const { context, item } = fixture(group)
  await context.calculateCartPromotions()
  assert.equal(item.discount_amount, 0)
  assert.equal(item.amount, 4950)
})

test('an in-flight cart change rejects the stale preview and releases the button', async () => {
  const { context, item, bundle, errors } = fixture()
  let finish
  context.refreshPromotionCatalog = () => new Promise(resolve => { finish = resolve })
  const pending = context.calculateCartPromotions()
  assert.equal(context.calculatingPromotions.value, true)
  assert.equal(await context.calculateCartPromotions(), false)
  item.quantity = 2
  finish(bundle)
  assert.equal(await pending, false)
  assert.equal(item.discount_amount, undefined)
  assert.equal(context.calculatingPromotions.value, false)
  assert.match(errors[0], /cart changed/)
})

test('offline preview uses cached promotion data', async () => {
  const { context, item } = fixture()
  context.offlineStore.isOffline = true
  context.refreshPromotionCatalog = () => { throw new Error('must not fetch offline') }
  assert.equal(await context.calculateCartPromotions(), true)
  assert.equal(item.amount, 1650)
})

for (const hostname of ['avenue88-testing.k.frappe.cloud', 'avenue88-hetzner.frappe.cloud']) test(`offline test controls are available on ${hostname}`, () => {
  const expression = source.match(/const showOfflineTestControl = ([\s\S]*?)\nconst offlineTestMode/)[1]
  assert.equal(vm.runInNewContext(expression, { window: { location: { hostname } } }), true)
})

test('offline test controls remain hidden on the live site and unrelated hosts', () => {
  const expression = source.match(/const showOfflineTestControl = ([\s\S]*?)\nconst offlineTestMode/)[1]
  for (const hostname of ['pos.avenue88.store', 'example.com', 'avenue88-hetzner.frappe.cloud.example.com']) {
    assert.equal(vm.runInNewContext(expression, { window: { location: { hostname } } }), false)
  }
})

test('checkout success preserves zero and partial tender instead of labelling credit as paid', () => {
  const expression = source.match(/const paidAmount = (paymentData\.paid_amount[^;]+);/g).map(line => line.match(/= (.*);/)[1]).find(value => value.includes('invoiceTotal'))
  for (const [paid, expected] of [[0, 0], [1000, 1000], [2495, 2495], [undefined, 2495]]) {
    assert.equal(vm.runInNewContext(expression, { paymentData: { paid_amount: paid }, invoiceTotal: 2495 }), expected)
  }
})
