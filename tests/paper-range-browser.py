"""Authenticated end-to-end paper ranges against isolated synthetic PostgREST."""
from playwright.sync_api import sync_playwright,expect
import json,urllib.request,os
BASE='http://127.0.0.1:3000'
def fixture(path,body=None):
 req=urllib.request.Request('http://127.0.0.1:54321/fixture/'+path,data=json.dumps(body).encode() if body is not None else None,headers={'Content-Type':'application/json'})
 return json.load(urllib.request.urlopen(req))
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 page=browser.new_page(viewport={'width':1440,'height':900}); errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 selected=fixture('paper-range')
 fixture('dashboard') # Also contains a legacy custom test.
 page.goto(BASE+'/auth')
 page.locator('#email').fill('fixture@example.invalid')
 page.locator('#password').fill('local-only-password')
 page.locator('form').get_by_role('button',name='Sign in',exact=True).click()
 page.wait_for_url('**/dashboard',timeout=20000)
 page.goto(BASE+'/custom-test')
 expect(page.get_by_text('3,275',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_role('button',name='All papers',exact=True)).to_have_attribute('aria-pressed','true')
 year=page.get_by_role('button',name='Year-wise',exact=True)
 expect(year).to_be_enabled(timeout=30000)
 year.click()
 expect(page.get_by_label('From year')).to_have_value('2015')
 expect(page.get_by_label('From year').locator('option')).to_have_count(3)
 page.get_by_label('From year').select_option('2020')
 expect(page.get_by_text('2,750',exact=True)).to_be_visible(timeout=30000)
 page.get_by_role('button',name='All matching',exact=True).click()
 expect(page.get_by_text('2750-question',exact=False)).to_be_visible()
 # Keeping All matching selected follows the available pool as filters change.
 page.get_by_role('button',name='Month-year-wise',exact=True).click()
 page.get_by_label('From session').select_option('2020-06')
 page.get_by_label('To session').select_option('2020-06')
 expect(page.get_by_text('2,000',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_text('2000-question',exact=False)).to_be_visible()
 expect(page.get_by_text('1 available paper in this range (inclusive).')).to_be_visible()
 expect(page.get_by_label('From session').locator('option')).to_have_count(2)
 # Unit/topic/difficulty are an intersection with the chosen session.
 page.get_by_text('Unit 1',exact=True).click()
 page.get_by_text('Fixture topic',exact=True).click()
 page.get_by_role('button',name='medium',exact=True).click()
 page.get_by_role('button',name='hard',exact=True).click()
 expect(page.get_by_text(str(selected['expected_combined']),exact=True)).to_be_visible(timeout=30000)
 # Count errors must disable Build and offer retry; no misleading stale count.
 fixture('fail',{'count':True})
 page.get_by_role('button',name='All papers',exact=True).click()
 expect(page.get_by_role('button',name='Retry matching count')).to_be_visible(timeout=30000)
 expect(page.get_by_role('button',name='Build & start')).to_be_disabled()
 fixture('fail',{'count':False})
 page.get_by_role('button',name='Retry matching count').click()
 expect(page.get_by_role('button',name='Build & start')).to_be_enabled(timeout=30000)
 # Reset filters and create all 2000 questions of the single requested session.
 page.reload()
 expect(page.get_by_text('3,275',exact=True)).to_be_visible(timeout=30000)
 page.get_by_role('button',name='Month-year-wise',exact=True).click()
 page.get_by_label('From session').select_option('2020-06')
 page.get_by_label('To session').select_option('2020-06')
 expect(page.get_by_text('2,000',exact=True)).to_be_visible(timeout=30000)
 page.get_by_role('button',name='All matching').click()
 page.screenshot(path='/tmp/forensique-paper-range-desktop.png',animations='disabled',full_page=True)
 page.set_viewport_size({'width':390,'height':844})
 assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1')
 page.screenshot(path='/tmp/forensique-paper-range-mobile.png',animations='disabled',full_page=True)
 page.set_viewport_size({'width':1440,'height':900})
 page.get_by_role('button',name='Build & start').click()
 page.wait_for_url('**/attempt/**',timeout=60000)
 expect(page.get_by_text('Question 1 of 2000',exact=True)).to_be_visible(timeout=60000)
 report=fixture('paper-range-report')
 assert report['range']=={'mode':'session','from':'2020-06','to':'2020-06'},report
 assert report['count']==report['unique']==2000 and report['exam_ids']==[report['expected_exam_id']],report
 page.get_by_role('button',name='Option A',exact=False).first.click()
 page.get_by_role('button',name='Submit test',exact=True).click()
 page.get_by_role('button',name='Confirm submission',exact=True).click()
 page.wait_for_url('**/results/**',timeout=30000)
 page.get_by_role('tab',name='Question review').click()
 expect(page.get_by_role('button',name='Correct (1)',exact=True)).to_be_visible(timeout=30000)
 page.goto(BASE+'/dashboard')
 custom=page.get_by_role('region',name='My custom tests')
 expect(custom.get_by_text('All units · 2000 Q',exact=True)).to_be_visible(timeout=30000)
 expect(custom.get_by_text('June 2020',exact=True)).to_be_visible()
 expect(custom.get_by_text('Unit 1 · 20 Q',exact=True)).to_be_visible()
 # Invalid range and entitlement checks do not create rows.
 baseline=fixture('check'); headers={'Authorization':'Bearer fixture-token'}
 bad={'paper_range':{'mode':'session','from':'2018-06','to':'2025-01'},'count':100}
 assert page.request.post(BASE+'/api/custom-test/create',headers=headers,data=bad).status==400
 assert page.request.post(BASE+'/api/custom-test/count',headers=headers,data=bad).status==400
 assert page.request.get(BASE+'/api/custom-test/papers').status==401
 assert fixture('check')==baseline
 fixture('account',{'kind':'notes','role':'student'})
 assert page.request.get(BASE+'/api/custom-test/papers',headers=headers).status==403
 assert page.request.post(BASE+'/api/custom-test/count',headers=headers,data={}).status==403
 assert not errors,errors
 print('PASS all/year/session modes, inclusive single-session range, live counts, combined filters, count-error retry, All matching, 2000 exact-range distinct questions, submission, persisted label, mobile layout and permissions.',flush=True)
 browser.close()
