import { test } from 'node:test'
import assert from 'node:assert/strict'
import { describeSubscription, getCurrentSubscription, subscriptionNav, canCancelSubscription, accountInitials, isCurrentNav, requestCycleEndCancellation } from '../lib/subscriptions/presentation.mjs'
const now = Date.parse('2026-12-30T00:00:00Z')
const plan = (overrides={}) => ({billing_type:'recurring',features:{tests:true,notes:false},...overrides})
const row = (overrides={}) => ({
  id:'s1',status:'active',created_at:'2026-12-01',expires_at:'2027-01-01',
  cancel_at_period_end:false,razorpay_subscription_id:'fixture-only',plans:plan(),...overrides,
})
test('preserves current active selection: strictly future expiry, latest expiry wins',()=>{
  const expired=row({id:'expired',expires_at:'2026-12-30T00:00:00Z'})
  const active=row({id:'active'})
  const latest=row({id:'latest',expires_at:'2027-01-15'})
  const pending=row({id:'pending',status:'created',expires_at:'2028-01-01'})
  const overdue=row({id:'past_due',status:'past_due',expires_at:'2028-01-01'})
  const rows=[expired,active,latest,pending,overdue]
  assert.equal(getCurrentSubscription(rows,now),latest)
  assert.equal(getCurrentSubscription([expired,pending,overdue],now),null)
  assert.equal(describeSubscription(rows,now).subscription,latest)
  assert.deepEqual(rows,[expired,active,latest,pending,overdue])
})
test('free, expired, past due, live cancellations and one-time plans use distinct states',()=>{
  assert.equal(describeSubscription([],now).kind,'free')
  assert.equal(describeSubscription([row({status:'created'}),row({status:'cancelled'})],now).kind,'free')
  for(const r of [row({status:'expired'}),row({expires_at:'2026-12-29'}),row({status:'cancelled',cancel_at_period_end:true})]) assert.equal(describeSubscription([r],now).kind,'expired')
  assert.equal(describeSubscription([row({status:'past_due'})],now).kind,'past_due')
  assert.equal(describeSubscription([row({cancel_at_period_end:true})],now).kind,'active')
  assert.equal(describeSubscription([row({plans:plan({billing_type:'one_time'})})],now).kind,'active')
  assert.equal(describeSubscription([row({plans:plan({features:{tests:false,notes:true}})})],now).kind,'active')
})
test('navbar labels and routes for each account state, including unknown state',()=>{
  const nav=(kind,extra={})=>subscriptionNav({kind,...extra})
  assert.deepEqual(nav('free'),{label:'Upgrade',href:'/pricing',prominent:true})
  assert.deepEqual(nav('expired'),{label:'Renew plan',href:'/pricing',prominent:true})
  for(const [kind,extra] of [['active',{}],['past_due',{}],['free',{role:'admin'}],['free',{loading:true}],['free',{error:new Error('network')}]]){
    assert.deepEqual(nav(kind,extra),{label:'Subscription',href:'/subscription',prominent:false})
  }
})
test('cancellation eligibility preserves recurring only and active cycle criteria',()=>{
  assert.equal(canCancelSubscription(row(),now),true)
  for(const r of [null,row({status:'past_due'}),row({expires_at:'2026-12-30T00:00:00Z'}),row({cancel_at_period_end:true}),row({razorpay_subscription_id:null}),row({plans:plan({billing_type:'one_time'})}),row({plans:null})]) assert.equal(canCancelSubscription(r,now),false)
})
test('initials and current-route indicators handle missing and long names',()=>{
  assert.equal(accountInitials('  Ajay Kumar  ','a@x.invalid'),'AK')
  assert.equal(accountInitials('', 'fixture@example.invalid'),'F')
  assert.equal(accountInitials(null,null),'A')
  assert.equal(isCurrentNav('/dashboard','/dashboard'),true)
  assert.equal(isCurrentNav('/admin/import','/admin'),true)
  assert.equal(isCurrentNav('/notes/unit-1','/notes'),true)
  assert.equal(isCurrentNav('/notes-old','/notes'),false)
  assert.equal(isCurrentNav('/dashboard','/'),false)
})
test('cancellation uses exactly the existing endpoint, token, body, and no direct writes',async()=>{
  const subscription=row({expires_at:new Date(Date.now()+86400000).toISOString()})
  const mock={auth:{getSession:async()=>({data:{session:{access_token:'local-fixture-token',user:{id:'self'}}}})}}
  const calls=[]
  const fake=async(url,opts)=>{calls.push({url,opts});return {ok:true,json:async()=>({ok:true})}}
  assert.deepEqual(await requestCycleEndCancellation(mock,'self',subscription,fake),{ok:true})
  assert.equal(calls.length,1)
  assert.equal(calls[0].url,'/api/billing/cancel')
  assert.equal(calls[0].opts.method,'POST')
  assert.equal(calls[0].opts.headers.Authorization,'Bearer local-fixture-token')
  assert.deepEqual(JSON.parse(calls[0].opts.body),{razorpay_subscription_id:'fixture-only'})
  await assert.rejects(requestCycleEndCancellation(mock,'other',subscription,fake),/session has expired/)
  await assert.rejects(requestCycleEndCancellation(mock,'self',{...subscription,cancel_at_period_end:true},fake),/cannot be cancelled/)
  await assert.rejects(requestCycleEndCancellation(mock,'self',{...subscription,plans:plan({billing_type:'one_time'})},fake),/cannot be cancelled/)
  assert.equal(calls.length,1)
  await assert.rejects(requestCycleEndCancellation(mock,'self',subscription,async()=>({ok:false,json:async()=>({error:'provider rejected'})})),/provider rejected/)
})
