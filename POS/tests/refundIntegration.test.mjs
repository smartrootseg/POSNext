import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import { createRequire } from 'node:module'
import { quoteOriginalRefund } from '../src/utils/avenue88_original_refunds.mjs'
const require=createRequire(import.meta.url)
const {parse,compileScript,compileTemplate}=require('@vue/compiler-sfc')
const source=readFileSync(new URL('../src/components/sale/Avenue88OfflineReturnDialog.vue',import.meta.url),'utf8')
const build=source.slice(source.indexOf('function buildReturnInvoice()'),source.indexOf('// Online and queued returns submit'))
const submit=source.slice(source.indexOf('async function handleCreateReturn()'),source.indexOf('function resetForm()'))
function fixture(partial=false,authorized=true){
 const errors=[],queued=[]
 const items=[{name:'paid',item_code:'A',return_qty:1,rate:2495,uom:'Unit',warehouse:'BRANCH',conversion_factor:1},...(!partial?[{name:'free',item_code:'B',return_qty:1,rate:0,uom:'Unit',warehouse:'BRANCH',conversion_factor:1}]:[])]
 const original={name:'ORIGINAL',customer:'CUSTOMER',company:'COMPANY',custom_avenue88_promotion_groups:[{title:'Offer',lines:[{sourceRow:'paid',qty:1},{sourceRow:'free',qty:1}]}]}
 const snapshot={version:1,invoice:'ORIGINAL',profile:'BRANCH',total:249500,tenders:{Cash:100000,'Credit Card':149500},returnedTotal:0,refunded:{},allowedModes:['Cash','Credit Card']}
 const context=vm.createContext({props:{enforceOriginalRefunds:true,posProfile:'BRANCH',posOpeningShift:'SHIFT'},originalInvoice:{value:original},selectedItems:{value:items},originalRefundQuote:{value:{payments:quoteOriginalRefund(snapshot,249500,'ORIGINAL','BRANCH')}},refundPayments:{value:[{mode_of_payment:'WRONG',amount:2495}]},returnReason:{value:''},canCreateReturn:{value:true},isSubmitting:{value:false},returnTotal:{value:2495},submitError:{value:''},isAuthorizationRequired:()=>!authorized,showWarning:m=>errors.push(m),validateSelectedItems:()=>true,openErrorDialog:m=>errors.push(m),syncStore:{isOffline:true,saveInvoiceOffline:async invoice=>queued.push(invoice)},crypto:{randomUUID:()=> 'RETURN-UUID'},invalidateReturnInvoice:()=>Promise.resolve(),session:{user:'CASHIER'},invoiceList:{value:[original]},closeReturnModal:()=>{},showSuccess:()=>{},__:m=>m,console,extractErrorMessage:e=>e.message})
 vm.runInContext(build+'\n'+submit,context)
 return {context,errors,queued}
}
test('offline partial Buy/Get return is rejected before any queue write',async()=>{
 const f=fixture(true);await f.context.handleCreateReturn();assert.equal(f.queued.length,0);assert.match(f.errors[0],/Return all items/)
})
test('offline full offer queues the original split as negative payments, ignoring editable legacy fields',async()=>{
 const f=fixture();await f.context.handleCreateReturn();assert.equal(f.queued.length,1)
 const invoice=JSON.parse(JSON.stringify(f.queued[0]))
 assert.deepEqual(invoice.payments,[{mode_of_payment:'Cash',amount:-1000},{mode_of_payment:'Credit Card',amount:-1495}])
 assert.equal(invoice.grand_total,-2495);assert.equal(invoice.return_against,'ORIGINAL');assert.equal(invoice.custom_avenue88_offline_invoice_uuid,'RETURN-UUID')
 assert.deepEqual(invoice.items.map(i=>i.qty),[-1,-1])
})
test('returns that require online authorization still cannot queue offline',async()=>{
 const f=fixture(false,false);await f.context.handleCreateReturn();assert.equal(f.queued.length,0);assert.match(f.errors[0],/authorization/)
})
test('deduplicated sync refreshes the open queue even with no newly posted invoices',async()=>{
 const store=readFileSync(new URL('../src/stores/posSync.js',import.meta.url),'utf8')
 const start=store.indexOf('async function syncAllPending()')
 const fn=store.slice(start,store.indexOf('\n\t/**',start))
 let refreshed=0
 const context=vm.createContext({isOffline:{value:false},syncPending:async()=>({success:0,skipped:1}),loadPendingInvoices:async()=>{refreshed++},showSuccess:()=>{},showWarning:()=>{},__:m=>m,log:{error:()=>{}}})
 vm.runInContext(fn,context);await context.syncAllPending();assert.equal(refreshed,1)
})
for(const path of ['sale/Avenue88OfflineReturnDialog.vue','sale/OfflineInvoicesDialog.vue'])test(path+' compiles',()=>{
 const text=readFileSync(new URL('../src/components/'+path,import.meta.url),'utf8')
 const parsed=parse(text,{filename:path});assert.deepEqual(parsed.errors,[])
 const script=compileScript(parsed.descriptor,{id:'test'})
 const template=compileTemplate({source:parsed.descriptor.template.content,filename:path,id:'test',compilerOptions:{bindingMetadata:script.bindings}})
 assert.deepEqual(template.errors,[])
})
