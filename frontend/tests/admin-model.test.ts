import { test } from 'node:test'
import assert from 'node:assert/strict'
import { initialData, dataSchema, modules, validateEntry, orderListSchema, localDate, ensurePkrWorkspace } from '../src/admin/model.ts'

test('starter menu and tables are valid independent copies',()=>{const one=initialData();const two=initialData();assert.equal(dataSchema.parse(one).records.menu.length,9);for(const module of modules)for(const entry of one.records[module.id]||[])assert.equal(validateEntry(module,entry.values),null);one.records.menu[0].values.name='Changed';assert.equal(two.records.menu[0].values.name,'Classic Cheeseburger')})
test('menu rejects missing names and invalid prices',()=>{const module=modules.find(m=>m.id==='menu')!;const values=initialData().records.menu[0].values;for(const price of ['-1','NaN','Infinity'])assert.ok(validateEntry(module,{...values,price}));assert.ok(validateEntry(module,{...values,name:' '}));assert.equal(validateEntry(module,{...values,price:'12.50'}),null)})
test('stock allows fractional quantities but seats must be whole',()=>{assert.equal(validateEntry(modules.find(m=>m.id==='inventory')!,{name:'Rice',unit:'lb',quantity:'1.25',minimum:'2',notes:''}),null);assert.ok(validateEntry(modules.find(m=>m.id==='tables')!,{name:'01',area:'Main hall',seats:'1.5'}))})
test('archived records and settings survive serialization',()=>{const data=initialData();data.records.menu[0].archived=true;data.settings.name='Test Restaurant';assert.deepEqual(dataSchema.parse(JSON.parse(JSON.stringify(data))),data)})
test('orders retain their original prices after menu updates',()=>{const order={id:'test',created:'2026-10-10T20:00:00.000Z',mode:'Takeaway',table:'',note:'',status:'New',total:450,lines:[{id:1,name:'Classic Cheeseburger',price:450,qty:1}]};const parsed=orderListSchema.parse([order]);const data=initialData();data.records.menu[0].values.price='600';assert.equal(parsed[0].total,450);assert.equal(parsed[0].lines[0].price,450);assert.equal(localDate(order.created),'2026-10-11')})
test('invalid order quantities and corrupted records are rejected',()=>{assert.equal(dataSchema.safeParse({version:2}).success,false);assert.equal(orderListSchema.safeParse([{id:'broken'}]).success,false)})

test('an older dollar workspace moves to rupees once, keeping prices the owner typed', () => {
  const data = initialData()
  data.settings = { ...data.settings, timeZone: 'America/New_York', currency: undefined }
  data.records.menu[0].values.price = '14.50' // untouched US sample price
  data.records.menu[1].values.price = '2999' // price the owner changed
  data.records.expenses = [{ id: 'demo-expenses-0', archived: false, values: { name: 'Demo · Electricity', category: 'Utilities', date: '2026-11-20', amount: '95.00', notes: '' } }]
  const converted = ensurePkrWorkspace(data)
  assert.equal(converted.settings.currency, 'PKR')
  assert.equal(converted.settings.timeZone, 'Asia/Karachi')
  assert.equal(converted.records.menu[0].values.price, '1250')
  assert.equal(converted.records.menu[1].values.price, '2999')
  assert.equal(converted.records.expenses[0].values.amount, '18500')
  assert.equal(ensurePkrWorkspace(converted), converted, 'running again changes nothing')
  assert.equal(initialData().settings.currency, 'PKR')
})
