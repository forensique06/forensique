"""Results redesign, recorded scoring integrity, and exact targeted practice."""
import json,os,urllib.request,re
from playwright.sync_api import sync_playwright,expect
BASE='http://127.0.0.1:3000'
def fixture(path,body=None):
 r=urllib.request.Request('http://127.0.0.1:54321/fixture/'+path,data=json.dumps(body).encode() if body is not None else None,headers={'Content-Type':'application/json'})
 return json.load(urllib.request.urlopen(r))
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 context=browser.new_context(viewport={'width':1440,'height':900})
 page=context.new_page();errors=[];requests=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 page.on('request',lambda r:requests.append(r.url))
 data=fixture('results');original=fixture('results-report');result_url=BASE+'/results/'+data['attempt_id']
 page.goto(BASE+'/auth');page.locator('#email').fill('fixture@example.invalid');page.locator('#password').fill('local-only-password')
 page.locator('form').get_by_role('button',name='Sign in',exact=True).click()
 page.wait_for_url('**/dashboard',timeout=20000);page.goto(result_url)
 expect(page.get_by_role('tab',name='Performance overview')).to_have_attribute('aria-selected','true')
 expect(page.get_by_text('Unit-wise performance',exact=True)).to_be_visible(timeout=30000)
 for label in ['Correct: 2','Incorrect: 9','Unattempted: 88','Dropped / bonus: 1']:
  expect(page.get_by_role('button',name='Review '+label,exact=True)).to_be_visible()
 expect(page.get_by_text('25%',exact=True)).to_be_visible()
 expect(page.get_by_text('11 / 100',exact=True)).to_be_visible()
 expect(page.get_by_text(re.compile('Answer accuracy excluding bonus: 18%'))).to_be_visible()
 expect(page.get_by_text('Time analysis',exact=True)).to_be_visible()
 assert not any('question_text' in url and 'explanation' in url for url in requests),'Overview eagerly fetched answer content'
 page.screenshot(path='/tmp/results-overview.png',full_page=True)
 page.get_by_role('button',name='Expand topics for Unit 2',exact=True).click()
 page.get_by_role('button',name='Review topic 2',exact=True).click()
 expect(page.get_by_role('tab',name='Question review')).to_have_attribute('aria-selected','true')
 expect(page.get_by_label('Unit filter')).to_have_value('40000000-0000-0000-0000-000000000002')
 page.get_by_role('button',name='Clear filters').click()
 page.get_by_role('button',name='Dropped / bonus (1)',exact=True).click()
 expect(page.get_by_text('Q3.',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_text(re.compile('even though no answer was selected'))).to_be_visible()
 expect(page.get_by_text('Correct answer (current key)',exact=True)).to_have_count(0)
 page.get_by_role('button',name='Incorrect (9)',exact=True).click()
 expect(page.get_by_text('Q1.',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_text('Synthetic explanation for review.')).to_be_visible()
 expect(page.get_by_label('Question year: 2025').first).to_be_visible()
 page.get_by_label('Year filter').select_option('2025')
 expect(page.get_by_text('Q1.',exact=True)).to_be_visible()
 page.get_by_label('Question type filter').select_option('statement_based')
 expect(page.get_by_text('Q4.',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_text('Q1.',exact=True)).to_have_count(0)
 page.get_by_role('button',name='Clear filters').click()
 expect(page.get_by_text('Q1.',exact=True)).to_be_visible(timeout=30000)
 page.get_by_role('button',name='Bookmark question 1',exact=True).click()
 expect(page.get_by_role('button',name='Remove bookmark for question 1',exact=True)).to_be_visible()
 page.get_by_role('button',name='Bookmarked (1)',exact=True).click()
 expect(page.get_by_text('Showing 1–1 of 1',exact=True)).to_be_visible()
 page.get_by_role('button',name='Remove bookmark for question 1',exact=True).click()
 expect(page.get_by_text('No questions match these filters.')).to_be_visible()
 page.get_by_role('button',name='Marked for review (2)',exact=True).click()
 expect(page.get_by_text('Q5.',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_text('Q21.',exact=True)).to_be_visible()
 page.get_by_label('Jump to question').fill('100');page.get_by_role('button',name='Go',exact=True).click()
 expect(page.get_by_text('Q100.',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_text('Showing 81–100 of 100',exact=True).first).to_be_visible()
 page.get_by_label('Review page',exact=True).select_option('0')
 expect(page.get_by_text('Q1.',exact=True)).to_be_visible(timeout=30000)
 page.get_by_role('button',name='Next',exact=True).click();expect(page.get_by_text('Q21.',exact=True)).to_be_visible(timeout=30000)
 page.get_by_role('button',name='Previous page (bottom)',exact=True).click();expect(page.get_by_text('Q1.',exact=True)).to_be_visible(timeout=30000)
 page.screenshot(path='/tmp/results-review.png',full_page=False)
 # Mobile widths and review filter interaction.
 for width in [320,390,640,768]:
  page.set_viewport_size({'width':width,'height':900})
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'),f'horizontal overflow {width}'
 page.set_viewport_size({'width':390,'height':844})
 page.get_by_role('button',name='Filters',exact=True).click()
 expect(page.get_by_label('Year filter')).to_be_visible()
 page.get_by_role('button',name='Filters',exact=True).click()
 page.get_by_role('tab',name='Performance overview').click()
 expect(page.get_by_text('Unit-wise performance',exact=True)).to_be_visible()
 page.screenshot(path='/tmp/results-mobile.png',full_page=True)
 page.set_viewport_size({'width':1440,'height':900})
 # Authorization and failure paths never mutate source attempt or create partial tests.
 headers={'Authorization':'Bearer '+data['token'],'Content-Type':'application/json'}
 api=BASE+'/api/results/incorrect-practice'
 body={'attempt_id':data['attempt_id'],'expected_count':9}
 assert context.request.post(api,data=body).status==401
 assert context.request.post(api,headers=headers,data={**body,'attempt_id':'00000000-0000-0000-0000-000000000000'}).status==404
 assert context.request.post(api,headers=headers,data={**body,'expected_count':10}).status==409
 fixture('account',{'role':'student','kind':'free'})
 assert context.request.post(api,headers=headers,data=body).status==403
 fixture('account',{'role':'admin','kind':'free'})
 fixture('fail',{'practice_membership':True})
 assert context.request.post(api,headers=headers,data=body).status==500
 fixture('fail',{'practice_membership':False})
 assert fixture('results-report')['custom']==[]
 page.get_by_role('button',name=re.compile('Practise incorrect questions')).click()
 page.wait_for_url('**/attempt/**',timeout=30000)
 expect(page.get_by_text('Question 1 of 9',exact=True)).to_be_visible(timeout=30000)
 report=fixture('results-report');assert report['source_fingerprint']==original['source_fingerprint']
 assert len(report['custom'])==1 and report['custom'][0]['members']==original['expected']
 assert report['custom'][0]['is_user_generated'] and report['custom'][0]['negative_marking']==False
 assert report['custom'][0]['marks_per_question']==2
 page.goto(result_url);expect(page.get_by_text('Unit-wise performance',exact=True)).to_be_visible(timeout=30000)
 page.get_by_role('button',name=re.compile('Retake test')).click()
 page.wait_for_url('**/attempt/**',timeout=30000)
 expect(page.get_by_text('Question 1 of 100',exact=True)).to_be_visible(timeout=30000)
 report=fixture('results-report');assert report['source_fingerprint']==original['source_fingerprint'] and report['attempts']==3
 assert not errors,errors
 browser.close()
 print('PASS: recorded score, bonus semantics, overview, filters/pagination, bookmarks, mobile, practice permissions/rollback, exact membership and retake')
