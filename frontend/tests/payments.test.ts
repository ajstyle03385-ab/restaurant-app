import {test} from 'node:test'
import assert from 'node:assert/strict'
import {toCents,preparePayment} from '../src/admin/payments.ts'
import {money,type Order} from '../src/admin/model.ts'
const order:Order={id:'test-order',created:'2026-10-11T12:00:00.000Z',mode:'Takeaway',table:'',note:'',status:'New',lines:[{id:1,name:'Burger',price:14.5,qty:2}],total:29}
test('cash change uses cents and underpayment is rejected',()=>{const p=preparePayment(order,[],'Cash','50.00','Cashier');assert.equal(p.amountCents,2900);assert.equal(p.changeCents,2100);assert.equal(p.tenderedCents,5000);assert.throws(()=>preparePayment(order,[],'Cash','28.99','Cashier'));assert.equal(preparePayment(order,[],'Cash','29','Cashier').changeCents,0)})
test('invalid tender amounts are rejected',()=>{for(const input of ['','-1','NaN','Infinity','1.234','1e4'])assert.throws(()=>toCents(input));assert.equal(toCents('0.10'),10);assert.equal(money(14.5),'Rs 14.50');assert.equal(money(1250),'Rs 1,250');assert.equal(money(125000),'Rs 125,000')})
test('duplicate payments cannot create a second receipt',()=>{const p=preparePayment(order,[],'Cash','29','Cashier');assert.throws(()=>preparePayment(order,[p],'Card','','Cashier'))})
test('card and online are explicitly marked simulations and do not change kitchen state',()=>{for(const method of ['Card','Online'] as const){const p=preparePayment(order,[],method,'','Cashier');assert.equal(p.source,'demo');assert.equal(p.changeCents,0);assert.ok(p.reference.startsWith('DEMO-'));assert.equal(p.order.status,'New')}assert.equal(order.status,'New')})
test('receipt snapshot is independent and inconsistent totals cannot be paid',()=>{const p=preparePayment(order,[],'Cash','29','Cashier');p.order.lines[0].name='Changed';assert.equal(order.lines[0].name,'Burger');assert.throws(()=>preparePayment({...order,total:100},[],'Cash','100','Cashier'))})
