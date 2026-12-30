from playwright.sync_api import sync_playwright, expect
import json, urllib.request, os, re
BASE='http://127.0.0.1:3000'
def fixture(path,body=None):
 req=urllib.request.Request('http://127.0.0.1:54321/fixture/'+path,data=json.dumps(body).encode() if body is not None else None,headers={'Content-Type':'application/json'})
 return json.load(urllib.request.urlopen(req))
def account(kind='free',role='student'):
 fixture('account',{'kind':kind,'role':role})

with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 page=browser.new_page(viewport={'width':1440,'height':900})
 page.on('pageerror',lambda e: print('PAGE ERROR',e,flush=True))
 # Guest routes contain no account-oriented controls.
 account()
 page.goto(BASE+'/')
 nav=page.get_by_role('navigation',name='Main navigation')
 expect(nav.get_by_role('link',name='Pricing',exact=True)).to_be_visible(timeout=15000)
 expect(nav.get_by_role('link',name='Sign in',exact=True)).to_be_visible()
 expect(nav.get_by_role('button',name='Account menu')).to_have_count(0)
 page.goto(BASE+'/subscription')
 page.wait_for_url('**/auth',timeout=15000)
 page.locator('#email').fill('fixture@example.invalid')
 page.locator('#password').fill('local-only-password')
 page.locator('form').get_by_role('button',name='Sign in',exact=True).click()
 page.wait_for_url('**/dashboard',timeout=20000)
 expect(nav.get_by_role('link',name='Upgrade',exact=True)).to_be_visible(timeout=15000)
 expect(nav.get_by_role('link',name='Dashboard',exact=True)).to_have_attribute('aria-current','page')
 expect(page.get_by_role('heading',name='Subscription',exact=True)).to_have_count(0)
 expect(page.get_by_role('heading',name='Available tests')).to_be_visible()
 expect(page.get_by_role('heading',name='My custom tests')).to_be_visible()
 page.get_by_role('button',name='Account menu').click()
 expect(page.get_by_role('menuitem',name='My profile')).to_be_visible()
 expect(page.get_by_role('menuitem',name='Admin panel')).to_have_count(0)
 page.keyboard.press('Escape')
 expect(page.get_by_role('button',name='Account menu')).to_be_focused()
 page.get_by_role('button',name='Account menu').click()
 page.get_by_role('menuitem',name='My profile').click()
 expect(page.get_by_role('heading',name='My profile')).to_be_visible(timeout=15000)
 expect(page.get_by_text('fixture@example.invalid',exact=True)).to_be_visible()
 page.get_by_role('link',name='My subscription',exact=True).click()
 expect(page.get_by_text('No active paid subscription')).to_be_visible(timeout=15000)
 expect(page.get_by_role('button',name='Cancel subscription')).to_have_count(0)
 # Private data: the fixture contains another user's active subscription.
 assert fixture('check')['subscriptions']==1
 print('PASS guest, free tier, account profile, ownership filtering, active route and keyboard menu.',flush=True)

 for kind, nav_label, text, cancel in [
   ('active','Subscription','Test Series',True),
   ('one_time','Subscription','Test Series - 3 Months',False),
   ('notes','Subscription','Notes',True),
   ('combined','Subscription','Combined',True),
   ('scheduled','Subscription','Cancels at cycle end',False),
   ('past_due','Subscription','Past due',False),
   ('expired','Renew plan','Expired',False),
   ('cancelled','Renew plan','Cancelled',False),
   ('created','Upgrade','No active paid subscription',False),
 ]:
  account(kind)
  page.goto(BASE+'/subscription')
  expect(nav.get_by_role('link',name=nav_label,exact=True)).to_be_visible(timeout=15000)
  expect(page.locator('main').get_by_text(text,exact=True).first).to_be_visible()
  expect(page.get_by_role('button',name='Cancel subscription')).to_have_count(int(cancel))
  if kind=='one_time': expect(page.get_by_text('One-time access',exact=True)).to_be_visible()
  if kind=='active': page.screenshot(path='/tmp/forensique-navbar-subscription-desktop.png',animations='disabled')
  if kind=='notes':
   expect(page.get_by_text('Not included in this plan',exact=True)).to_be_visible()
   page.goto(BASE+'/dashboard')
   expect(page.get_by_text('Fixture premium exam',exact=True)).to_be_visible(timeout=15000)
   expect(page.get_by_role('button',name='Subscribe to unlock').first).to_be_visible()
  if kind=='active':
   page.goto(BASE+'/dashboard')
   expect(page.get_by_text('Fixture premium exam',exact=True)).to_be_visible(timeout=15000)
   expect(page.get_by_role('button',name='Subscribe to unlock')).to_have_count(0)
 print('PASS recurring, one-time, notes-only, combined, scheduled cancellation, past-due, expired, and abandoned checkout presentation; test gating unchanged.',flush=True)

 # Errors must not mislabel an account as free or offer cancellation.
 fixture('fail',{'subscription':True})
 page.goto(BASE+'/subscription')
 expect(page.get_by_text('Unable to load your subscription.',exact=False)).to_be_visible(timeout=15000)
 expect(nav.get_by_role('link',name='Subscription',exact=True)).to_be_visible()
 fixture('fail',{'subscription':False})
 page.get_by_role('button',name='Retry',exact=True).click()
 expect(page.get_by_text('No active paid subscription')).to_be_visible()
 account('active')
 page.goto(BASE+'/subscription')
 cancel=page.get_by_role('button',name='Cancel subscription')
 expect(cancel).to_be_visible(timeout=15000)
 calls=[]; failure=[True]
 def cancel_route(route):
  request=route.request
  calls.append(request.post_data_json)
  assert request.headers['authorization'].startswith('Bearer ')
  assert request.post_data_json=={'razorpay_subscription_id':'fixture-subscription'}
  if failure[0]:
   route.fulfill(status=500,json={'error':'Fixture provider refused'})
  else:
   fixture('schedule-cancellation',{})
   route.fulfill(status=200,json={'ok':True})
 page.route('**/api/billing/cancel',cancel_route)
 page.once('dialog',lambda d:d.dismiss())
 cancel.click()
 assert len(calls)==0
 page.once('dialog',lambda d:d.accept())
 cancel.click()
 expect(page.get_by_text('Fixture provider refused')).to_be_visible()
 failure[0]=False
 page.once('dialog',lambda d:d.accept())
 cancel.click()
 expect(page.get_by_text('Cancellation scheduled. You keep access until',exact=False)).to_be_visible()
 expect(page.get_by_text('Cancels at cycle end',exact=True)).to_be_visible()
 expect(cancel).to_have_count(0)
 assert len(calls)==2
 page.reload()
 expect(page.get_by_text('Cancels at cycle end',exact=True)).to_be_visible(timeout=15000)
 expect(cancel).to_have_count(0)
 page.unroute('**/api/billing/cancel')
 print('PASS cancellation dismiss, error, success, reload and session payload; no real billing calls.',flush=True)

 # Mock the payment widget and billing endpoints so neither real checkout nor
 # payment verification can be invoked. Exercise existing pricing UI contracts.
 script="""class FixtureRazorpay { constructor(options) {this.options=options;} on() {} open() {const o=this.options; if (window.fixtureDismiss) {o.modal.ondismiss();return;} const payload={razorpay_payment_id:'fixture-payment',razorpay_signature:'fixture-signature'}; if(o.order_id)payload.razorpay_order_id=o.order_id;else payload.razorpay_subscription_id=o.subscription_id;o.handler(payload);} } window.Razorpay=FixtureRazorpay;"""
 page.route('https://checkout.razorpay.com/v1/checkout.js',lambda r:r.fulfill(status=200,content_type='application/javascript',body=script))
 billing_calls=[]
 def billing(route):
  req=route.request; path=req.url.split('/api/billing/')[-1]; data=req.post_data_json
  assert req.headers['authorization'].startswith('Bearer ')
  billing_calls.append((path,data))
  if path=='create-subscription': assert data['plan_id']=='fixture-test-series'; result={'subscription_id':'fixture-subscription','razorpay_key_id':'fixture-key'}
  elif path=='create-order': assert data['plan_id']=='fixture-three-month'; result={'order_id':'fixture-order','razorpay_key_id':'fixture-key'}
  elif path=='verify': assert data['razorpay_subscription_id']=='fixture-subscription'; account('active'); result={'ok':True}
  elif path=='verify-order': assert data['razorpay_order_id']=='fixture-order'; account('one_time'); result={'ok':True}
  elif path=='cancel-pending': assert data['razorpay_subscription_id']=='fixture-subscription'; result={'ok':True}
  else: raise AssertionError(path)
  route.fulfill(status=200,json=result)
 page.route('**/api/billing/**',billing)
 account('free')
 page.goto(BASE+'/pricing')
 subscribe=page.get_by_role('button',name='Subscribe',exact=True)
 expect(subscribe).to_be_enabled(timeout=20000)
 page.evaluate('window.fixtureDismiss=true')
 subscribe.click()
 expect(subscribe).to_be_enabled(timeout=15000)
 assert [path for path,_ in billing_calls]==['create-subscription','cancel-pending'],billing_calls
 page.evaluate('window.fixtureDismiss=false')
 subscribe.click()
 page.wait_for_url('**/dashboard?upgraded=1',timeout=20000)
 expect(page.get_by_text('Payment received.',exact=False)).to_be_visible()
 page.get_by_role('link',name='View subscription',exact=True).click()
 expect(page.locator('main').get_by_text('Test Series',exact=True)).to_be_visible(timeout=15000)
 account('free')
 page.goto(BASE+'/pricing')
 page.get_by_role('button',name=re.compile('^Buy for')).click(timeout=20000)
 page.wait_for_url('**/dashboard?upgraded=1',timeout=20000)
 page.get_by_role('link',name='View subscription',exact=True).click()
 expect(page.locator('main').get_by_text('Test Series - 3 Months',exact=True)).to_be_visible(timeout=15000)
 assert [path for path,_ in billing_calls]==['create-subscription','cancel-pending','create-subscription','verify','create-order','verify-order'],billing_calls
 print('PASS mocked recurring checkout dismissal, recurring verification, one-time verification and payment-success link.',flush=True)

 account('free','admin')
 page.goto(BASE+'/dashboard')
 expect(nav.get_by_role('link',name='Subscription',exact=True)).to_be_visible(timeout=15000)
 expect(nav.get_by_role('link',name='Admin',exact=True)).to_have_count(0)
 page.get_by_role('button',name='Account menu').click()
 expect(page.get_by_role('menuitem',name='Admin panel')).to_have_attribute('href','/admin/import')
 page.keyboard.press('Escape')
 page.screenshot(path='/tmp/forensique-navbar-desktop.png',animations='disabled')
 for width in [320,375,768]:
  page.set_viewport_size({'width':width,'height':860})
  expect(page.get_by_role('button',name='Open menu')).to_be_visible()
  page.get_by_role('button',name='Open menu').click()
  mobile=page.get_by_role('navigation',name='Mobile navigation')
  expect(mobile.get_by_role('link',name='Dashboard',exact=True)).to_have_attribute('aria-current','page')
  expect(mobile.get_by_role('link',name='Subscription',exact=True)).to_be_visible()
  expect(mobile.get_by_role('link',name='Admin panel',exact=True)).to_be_visible()
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
  if width==375:page.screenshot(path='/tmp/forensique-navbar-mobile.png',animations='disabled')
  page.keyboard.press('Escape')
  expect(page.get_by_role('button',name='Open menu')).to_be_focused()
 page.get_by_role('button',name='Open menu').click()
 page.get_by_role('navigation',name='Mobile navigation').get_by_role('link',name='Subscription',exact=True).click()
 expect(page.get_by_role('heading',name='Subscription',exact=True)).to_be_visible()
 expect(page.get_by_text('Administrator access is independent',exact=False)).to_be_visible()
 page.screenshot(path='/tmp/forensique-navbar-subscription-mobile.png',animations='disabled')
 expect(page.get_by_role('dialog')).to_have_count(0)
 page.get_by_role('button',name='Open menu').click()
 page.get_by_role('navigation',name='Mobile navigation').get_by_role('button',name='Sign out').click()
 page.wait_for_url(BASE+'/',timeout=20000)
 expect(page.get_by_role('button',name='Open menu')).to_be_visible()
 page.get_by_role('button',name='Open menu').click()
 expect(page.get_by_role('navigation',name='Mobile navigation').get_by_role('link',name='Pricing',exact=True)).to_have_count(1)
 print('PASS administrator menu, mobile 320/375/768px, keyboard focus, closes on navigation, and sign-out.',flush=True)
 browser.close()
