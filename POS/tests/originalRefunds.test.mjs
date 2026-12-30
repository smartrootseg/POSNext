import assert from 'node:assert/strict'
import { test } from 'node:test'
import { quoteOriginalRefund } from '../src/utils/avenue88_original_refunds.mjs'
const context = (patch={}) => ({version:1, invoice:'ORIGINAL', profile:'BRANCH', total:249500, tenders:{Cash:100000,'Credit Card':149500}, returnedTotal:0, refunded:{}, allowedModes:['Cash','Credit Card'], ...patch})
const quote=(c,amount)=>quoteOriginalRefund(c,amount,'ORIGINAL','BRANCH')
test('whole split offer returns exactly the original cash and card amounts',()=>assert.deepEqual(quote(context(),249500),[{mode_of_payment:'Cash',amount:1000},{mode_of_payment:'Credit Card',amount:1495}]))
test('original cash change is excluded from the cached net tender',()=>assert.deepEqual(quote(context({total:399200,tenders:{Cash:399200}}),399200),[{mode_of_payment:'Cash',amount:3992}]))
test('unpaid credit return issues no cash or card refund',()=>assert.deepEqual(quote(context({tenders:{}}),249500),[]))
test('partially paid return refunds only the paid proportion',()=>assert.deepEqual(quote(context({total:220600,tenders:{Cash:10000}}),110300),[{mode_of_payment:'Cash',amount:50}]))
test('repeated returns preserve cumulative rounding and exhaust each tender exactly',()=>{
 const c=context({total:3,tenders:{Cash:1,'Credit Card':2}})
 assert.deepEqual(quote(c,1),[{mode_of_payment:'Credit Card',amount:.01}])
 c.returnedTotal=1;c.refunded={'Credit Card':1}
 assert.deepEqual(quote(c,1),[{mode_of_payment:'Cash',amount:.01}])
 c.returnedTotal=2;c.refunded={Cash:1,'Credit Card':1}
 assert.deepEqual(quote(c,1),[{mode_of_payment:'Credit Card',amount:.01}])
})
test('stale previous refunds and excessive totals fail closed',()=>{
 assert.throws(()=>quote(context({returnedTotal:249500}),1),/exceeds/)
 assert.throws(()=>quote(context({refunded:{Cash:100001}}),1),/exceed/)
 assert.throws(()=>quote(context({returnedTotal:1,refunded:{Cash:1000}}),1),/split/)
})
test('missing snapshot and wrong invoice or branch fail closed',()=>{
 assert.throws(()=>quote(null,100),/online/)
 assert.throws(()=>quote(context({profile:'OTHER'}),100),/online/)
 assert.throws(()=>quote(context({invoice:'OTHER'}),100),/online/)
})
test('unsupported original modes cannot be substituted',()=>assert.throws(()=>quote(context({allowedModes:['Cash']}),249500),/not enabled/))
test('rounding uses exact integers without unsupported BigInt literal syntax',()=>{
 assert.deepEqual(quote(context({total:105,tenders:{Cash:105}}),53),[{mode_of_payment:'Cash',amount:.53}])
 assert.throws(()=>quote(context(),NaN),/Invalid/)
 assert.throws(()=>quote(context({total:Number.MAX_SAFE_INTEGER+1}),1),/Invalid/)
})
