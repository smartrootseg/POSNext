import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import vm from 'node:vm'
import {test} from 'node:test'
const source=readFileSync(new URL('../src/components/ShiftClosingDialog.vue',import.meta.url),'utf8')
const start=source.indexOf('const netCashImpact = computed(')
const helper=source.slice(start,source.indexOf('// Count of sales invoices',start))
for(const [label,collected,sales,expenses,expected] of [
 ['partly paid sales',100,2206,5,95],['fully returned credit sales',2495,18371.75,5,2490],
 ['zero collected with expenses',0,1000,5,-5],['zero sales and no expenses',0,0,0,0]
]) test('net collected after expenses: '+label,()=>{
 const context=vm.createContext({closingData:{value:{expenses_total:expenses,sales_total:sales}},collectedAmount:{value:collected},computed:f=>({get value(){return f()}})})
 vm.runInContext(helper+';globalThis.actual=netCashImpact.value',context)
 assert.equal(context.actual,expected)
})

import { remainingShiftBalance, closingPreviewKey } from '../src/utils/shiftBalances.mjs'
test('returned credit respects authoritative zero while true and partial debts stay visible',()=>{
 assert.equal(remainingShiftBalance({sales_invoice:'A',outstanding_amount:2495,remaining_outstanding_amount:0}),0)
 assert.equal(remainingShiftBalance({sales_invoice:'A',outstanding_amount:2495,remaining_outstanding_amount:500}),500)
 assert.equal(remainingShiftBalance({sales_invoice:'A',outstanding_amount:2495,remaining_outstanding_amount:2495}),2495)
 assert.equal(remainingShiftBalance({is_return:1,outstanding_amount:-2495}),0)
})
test('older cached rows offset only the linked unpaid-credit portion of returns',()=>{
 const sale={sales_invoice:'A',outstanding_amount:2495}
 const unrelated={is_return:1,return_against:'B',outstanding_amount:-2495}
 const full={is_return:1,return_against:'A',outstanding_amount:-2495}
 const partial={is_return:1,return_against:'A',outstanding_amount:-995}
 assert.equal(remainingShiftBalance(sale,[unrelated]),2495)
 assert.equal(remainingShiftBalance(sale,[full]),0)
 assert.equal(remainingShiftBalance(sale,[partial]),1500)
 assert.equal(remainingShiftBalance(sale,[{...full,outstanding_amount:0}]),2495)
 assert.equal(remainingShiftBalance({...sale,remaining_outstanding_amount:1500},[full]),1500)
})
test('preview keys isolate user, profile and opening shift',()=>{
 const a=closingPreviewKey('cashier1','Branch2','SHIFT1')
 assert.notEqual(a,closingPreviewKey('cashier2','Branch2','SHIFT1'))
 assert.notEqual(a,closingPreviewKey('cashier1','Branch3','SHIFT1'))
 assert.notEqual(a,closingPreviewKey('cashier1','Branch2','SHIFT2'))
})
test('both mobile and desktop use corrected balance and pending/settled labels',()=>{
 assert.equal((source.match(/Credit settled/g)||[]).length,2)
 assert.equal((source.match(/Return pending sync/g)||[]).length,2)
 assert.equal(source.includes('v-if="invoice.outstanding_amount > 0"'),false)
})

function closingLoaderFixture({offline=true,missing=false,expired=false,pending=[]}={}) {
 const cached={cachedAt:Date.now()-(expired?86400001:0),data:{pos_transactions:[{sales_invoice:'A',outstanding_amount:2495,remaining_outstanding_amount:0}],payment_reconciliation:[]}}
 let calls=0, saved
 const context=vm.createContext({
  console,Date,JSON,Set,session:{user:'cashier'},shiftStore:{profileName:'Branch2'},
  props:{openingShift:'SHIFT1'},syncStore:{isOffline:offline,pendingExpensesCount:0},
  offlinePreview:{value:false},previewCachedAt:{value:null},pendingReturnNames:{value:new Set()},
  hasPendingDocuments:{value:false},errorMessage:{value:''},closingData:{value:null},
  invoiceCount:{value:1},showInvoiceDetails:{value:false},closingPreviewKey,
  offlineWorker:{getOfflineInvoices:async()=>pending},
  db:{settings:{get:async key=>{assert.equal(key,closingPreviewKey('cashier','Branch2','SHIFT1'));return missing?null:{value:cached}},
    put:async row=>{saved=row}}},
  closingDataResource:{submit:async()=>{calls++;if(offline)throw Error('Offline preview must not request server');return cached.data}},
  reactive:x=>x,calculateDifference(){},
 })
 const from=source.indexOf('async function loadClosingData()')
 const to=source.indexOf('function calculateDifference(',from)
 assert.ok(from>=0 && to>from)
 vm.runInContext(source.slice(from,to),context)
 return {context,calls:()=>calls,saved:()=>saved}
}
test('offline shift preview loads user-scoped cache without server requests',async()=>{
 const f=closingLoaderFixture()
 await f.context.loadClosingData()
 assert.equal(f.calls(),0)
 assert.equal(f.context.offlinePreview.value,true)
 assert.equal(f.context.errorMessage.value,'')
 assert.equal(remainingShiftBalance(f.context.closingData.value.pos_transactions[0]),0)
})
test('missing or expired offline preview asks for online refresh without guessing balances',async()=>{
 for(const options of [{missing:true},{expired:true}]) {
  const f=closingLoaderFixture(options)
  await f.context.loadClosingData()
  assert.equal(f.calls(),0)
  assert.equal(f.context.closingData.value,null)
  assert.match(f.context.errorMessage.value,/online.*refresh/)
 }
})
test('pending offline returns are marked only for their current opening shift',async()=>{
 const f=closingLoaderFixture({pending:[
  {synced:false,data:{posa_pos_opening_shift:'SHIFT1',is_return:1,return_against:'A'}},
  {synced:false,data:{posa_pos_opening_shift:'OTHER',is_return:1,return_against:'B'}},
  {synced:true,data:{posa_pos_opening_shift:'SHIFT1',is_return:1,return_against:'C'}},
 ]})
 await f.context.loadClosingData()
 assert.equal(f.context.hasPendingDocuments.value,true)
 assert.deepEqual([...f.context.pendingReturnNames.value],['A'])
})
