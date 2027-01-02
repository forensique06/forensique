"""End-to-end against the local synthetic PostgREST fixture, never production."""
from playwright.sync_api import sync_playwright, expect
import json, urllib.request, os
BASE='http://127.0.0.1:3000'
def fixture(path):
 return json.load(urllib.request.urlopen('http://127.0.0.1:54321/fixture/'+path))
def sample(test_id,session,year,paper,**extra):
 return dict(test_id=test_id,test_type='previous_year',exam_name='UGC NET',subject='Forensic Science',
  session=session,year=year,paper=paper,total_questions=1,duration_minutes=5,
  marks_per_question=2,negative_marking=False,
  questions=[dict(question_code=test_id+'_Q1',question_text='Which colour is associated with a clear daytime sky?',
   options=[dict(option_id=str(i+1),option_text=color) for i,color in enumerate(['Blue','Red','Black','Green'])],
   correct_option_label='1',content_format='plain',answer_status='valid',unit='Unit 1')],**extra)
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 page=browser.new_page(viewport={'width':1440,'height':900})
 errors=[]
 page.on('pageerror',lambda e:errors.append(str(e)))
 fixture('dashboard')
 headers={'Authorization':'Bearer fixture-token'}
 # Validate permissions and early rejection without writes.
 baseline=fixture('check')
 invalid=sample('UGC_NET_FS_2026_06','Invalid',2026,'Paper II')
 result=page.request.post(BASE+'/api/admin/import',headers=headers,data=invalid)
 assert result.status==400,result.text()
 assert fixture('check')==baseline
 assert page.request.post(BASE+'/api/admin/import',data=invalid).status==401
 cases=[
  (sample('UGC_NET_FS_2026_06','June',2026,'Paper-II'),'June 2026 — Paper II'),
  (sample('UGC_NET_FS_2015_DEC','DEC',2015,'Paper-II & Paper-III Combined'),'December 2015 — Papers II & III'),
  (sample('UGC_NET_FS_2026_08_shift2','August',2026,'Paper II',shift=2),'August 2026 — Paper II (Shift 2)'),
 ]
 def import_paper(raw,mode):
  response=page.request.post(BASE+'/api/admin/import',headers=headers,data={'action':'validate','payload':raw,'mode':mode})
  assert response.ok,response.text()
  checked=response.json();assert checked['ok'],checked
  response=page.request.post(BASE+'/api/admin/import',headers=headers,data={'action':'save','payload':raw,'mode':mode,'fingerprint':checked['fingerprint'],'approve_taxonomy':True,'filename':'title.json'})
  assert response.ok,response.text()
  response=page.request.post(BASE+'/api/admin/import',headers=headers,data={'action':'publish','job_id':response.json()['id'],'confirm':True})
  assert response.ok,response.text()
  return response.json()
 def live_counts():return {k:v for k,v in fixture('check').items() if k!='admin_import_jobs'}
 for data,title in cases:
  result=import_paper(data,'new')
  assert result['test']['title']==title,result
  assert result['counts']['inserted']==1,result
  saved_id=result['test']['id']
  after=live_counts()
  repeat=import_paper(data,'update')
  assert repeat['test']['id']==saved_id and repeat['test']['title']==title,repeat
  assert repeat['counts']['unchanged']==1,repeat
  assert live_counts()==after
 # Sign in and ensure the new naming works in the actual dashboard UI.
 page.goto(BASE+'/auth')
 page.locator('#email').fill('fixture@example.invalid')
 page.locator('#password').fill('local-only-password')
 page.locator('form').get_by_role('button',name='Sign in',exact=True).click()
 page.wait_for_url('**/dashboard',timeout=20000)
 available=page.get_by_role('region',name='Available tests')
 custom=page.get_by_role('region',name='My custom tests')
 expect(custom.get_by_text('Unit 1 · 20 Q',exact=True)).to_be_visible(timeout=30000)
 for data,title in cases:expect(available.get_by_text(title,exact=True)).to_be_visible()
 available.get_by_label('Search available tests').fill('UGC NET June 2026 — Paper-II')
 expect(available.get_by_role('button',name='Start attempt')).to_have_count(1)
 expect(available.get_by_text('June 2026 — Paper II',exact=True)).to_be_visible()
 available.get_by_label('Exam year').select_option('2026')
 available.get_by_label('Exam session').select_option('6')
 expect(available.get_by_role('button',name='Start attempt')).to_have_count(1)
 available.get_by_role('button',name='Start attempt').click()
 page.wait_for_url('**/attempt/**',timeout=30000)
 expect(page.get_by_text('June 2026 — Paper II',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_text('Question 1 of 1',exact=True)).to_be_visible()
 page.get_by_role('button',name='Blue',exact=False).click()
 page.get_by_role('button',name='Submit test',exact=True).click()
 page.get_by_role('button',name='Confirm submission',exact=True).click()
 page.wait_for_url('**/results/**',timeout=30000)
 page.get_by_role('tab',name='Question review').click()
 expect(page.get_by_text('June 2026 — Paper II',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_role('button',name='Correct (1)',exact=True)).to_be_visible()
 page.goto(BASE+'/analytics')
 expect(page.get_by_role('heading',name='Performance analytics')).to_be_visible(timeout=30000)
 expect(page.locator('[aria-label="Tests completed"]')).to_contain_text('1')
 page.goto(BASE+'/dashboard')
 recent=page.get_by_role('region',name='Recent attempts')
 expect(recent.get_by_text('June 2026 — Paper II',exact=True)).to_be_visible(timeout=30000)
 expect(custom.get_by_text('Unit 1 · 20 Q',exact=True)).to_be_visible()
 assert not errors,errors
 print('PASS admin import and reimport (single, combined, shift), invalid/unauthenticated rejection without writes, title search/filters, attempt start/submission/review, Analytics/history and unchanged fixture custom title.',flush=True)
 browser.close()
