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
