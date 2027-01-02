"""Admin workflow through actual API + isolated PostgreSQL migration bridge."""
from playwright.sync_api import sync_playwright,expect
import json,os,urllib.request,re
BASE='http://127.0.0.1:3000'
def fixture(path,body=None):
 r=urllib.request.Request('http://127.0.0.1:54321/fixture/'+path,data=json.dumps(body).encode() if body is not None else None,headers={'Content-Type':'application/json'})
 return json.load(urllib.request.urlopen(r))
def live_counts():return {k:v for k,v in fixture('check').items() if k!='admin_import_jobs'}
def q(i,**kw):
 return dict(question_code=f'BROWSER_2026_06_Q{i}',question_number=i,question_text=f'Synthetic browser question {i}',unit='Unit 1',topic='Fixture browser topic',subtopic='Fixture browser subtopic',content_format='plain',answer_status='valid',options=[dict(option_id=str(j+1),option_text=o) for j,o in enumerate(['Alpha','Beta','Gamma','Delta'])],correct_option_label='1',difficulty='medium',explanation='Synthetic explanation.',**kw)
questions=[q(1),q(2),q(3)]
questions[1].update(content_format='statement_based',statements=[{'label':'A','text':'Synthetic statement'}])
questions[2].update(answer_status='dropped',correct_option_label=None,passage_id='P1')
data=dict(test_id='BROWSER_2026_06',test_type='previous_year',exam_name='UGC NET',session='June',year=2026,paper='Paper II',total_questions=3,duration_minutes=12,marks_per_question=2,negative_marking=False,questions=questions,passages=[dict(passage_id='P1',passage_text='Synthetic passage')])
with sync_playwright() as p:
 browser=p.chromium.launch(executable_path=os.environ.get('CHROMIUM_EXECUTABLE') or None,headless=True,args=['--no-sandbox','--disable-dev-shm-usage'])
 context=browser.new_context(viewport={'width':1440,'height':900},accept_downloads=True)
 page=context.new_page();errors=[];page.on('pageerror',lambda e:errors.append(str(e)))
 headers={'Authorization':'Bearer fixture-token'}
 baseline=live_counts()
 assert page.request.post(BASE+'/api/admin/import',data={'action':'validate','payload':data}).status==401
 # Non-admin even with valid token may not validate, read drafts, or publish.
 fixture('account',{'role':'student','kind':'free'})
 assert page.request.post(BASE+'/api/admin/import',headers=headers,data={'action':'validate','payload':data}).status==403
 assert page.request.get(BASE+'/api/admin/import',headers=headers).status==403
 fixture('account',{'role':'admin','kind':'free'})
 baseline=live_counts()
 page.goto(BASE+'/auth');page.locator('#email').fill('fixture@example.invalid');page.locator('#password').fill('fixture-password')
 page.locator('form').get_by_role('button',name='Sign in',exact=True).click();page.wait_for_url('**/dashboard',timeout=20000)
 page.goto(BASE+'/admin/import')
 expect(page.get_by_role('heading',name='Test administration')).to_be_visible(timeout=30000)
 # File selection never sends an import request or writes.
 invalid={**data,'total_questions':99}
 page.get_by_label('Upload test JSON').set_input_files({'name':'invalid.json','mimeType':'application/json','buffer':json.dumps(invalid).encode()})
 assert live_counts()==baseline
 page.get_by_role('button',name='Validate',exact=True).click()
 expect(page.get_by_text('Validation errors (1)',exact=True)).to_be_visible(timeout=30000)
 assert live_counts()==baseline
 page.get_by_label('Upload test JSON').set_input_files({'name':'paper.json','mimeType':'application/json','buffer':json.dumps(data).encode()})
 assert live_counts()==baseline
 page.get_by_role('button',name='Validate',exact=True).click()
 expect(page.get_by_text('June 2026 — Paper II',exact=True)).to_be_visible(timeout=30000)
 expect(page.get_by_text('New topics and subtopics require approval (2)')).to_be_visible()
 assert live_counts()==baseline
 expect(page.get_by_role('button',name='Save as draft')).to_be_disabled()
 page.get_by_label('Approve creating these taxonomy entries at publication').check()
 page.get_by_role('button',name='Preview paper',exact=True).click()
 expect(page.get_by_text('Question 1 of 3',exact=True)).to_be_visible()
 expect(page.get_by_text('Correct answer',exact=True)).to_be_visible()
 page.get_by_role('button',name='Preview question 2',exact=True).click()
 expect(page.get_by_text('Synthetic statement',exact=False).last).to_be_visible()
 page.get_by_role('button',name='Preview question 3',exact=True).click()
 expect(page.get_by_text('Synthetic passage',exact=True)).to_be_visible()
 expect(page.get_by_text('Dropped / bonus',exact=True)).to_be_visible()
 expect(page.get_by_text('Correct answer',exact=True)).to_have_count(0)
 page.get_by_label('Jump to preview question').fill('1');page.get_by_role('button',name='Go',exact=True).click()
 expect(page.get_by_text('Question 1 of 3',exact=True)).to_be_visible()
 page.screenshot(path='/tmp/admin-import-preview.png',full_page=False)
 page.get_by_role('button',name='Save as draft').click()
 expect(page.get_by_text('Draft saved privately. No questions have been published.')).to_be_visible(timeout=30000)
 assert live_counts()==baseline
 # Reload, resume draft, confirm publication.
 page.reload();expect(page.get_by_role('tab',name='Import history')).to_be_visible(timeout=30000)
 page.get_by_role('tab',name='Import history').click()
 page.get_by_role('button',name='Resume draft').click()
 expect(page.get_by_text('Students cannot access this draft.')).to_be_visible(timeout=30000)
 page.get_by_role('button',name='Publish test',exact=True).click()
 page.get_by_role('button',name='Cancel',exact=True).click()
 assert live_counts()==baseline
 page.get_by_role('button',name='Publish test',exact=True).click()
 page.get_by_role('button',name='Confirm publication').click()
 expect(page.get_by_text('Import complete',exact=True)).to_be_visible(timeout=30000)
 after=live_counts();assert after['questions']==baseline['questions']+3 and after['answers']==baseline['answers']+3 and after['tests']==baseline['tests']+1
 assert after['test_attempts']==baseline['test_attempts']
 page.get_by_role('button',name='View import history').click()
 with page.expect_download() as dl:page.get_by_role('button',name='Recovery snapshot').click()
 assert dl.value.suggested_filename.endswith('.json')
 page.get_by_role('tab',name='Manage tests').click()
 page.get_by_label('Search regular tests').fill('June 2026')
 page.get_by_role('button',name='Archive',exact=True).click();page.get_by_role('button',name='Confirm archive').click()
 expect(page.get_by_role('button',name='Restore',exact=True)).to_be_visible(timeout=30000)
 page.get_by_role('button',name='Restore',exact=True).click();page.get_by_role('button',name='Confirm restore').click()
 expect(page.get_by_role('button',name='Archive',exact=True)).to_be_visible(timeout=30000)
 assert live_counts()==after
 page.get_by_role('tab',name='Import test').click()
 page.get_by_role('button',name='Start another import').click()
 for width in [320,390,768]:
  page.set_viewport_size({'width':width,'height':844})
  assert page.evaluate('document.documentElement.scrollWidth <= innerWidth+1'),f'overflow at {width}'
 page.screenshot(path='/tmp/admin-import-mobile.png',full_page=True)
 # Former public answer file absent; synthetic template remains.
 assert page.request.get(BASE+'/UGC_NET_FS_2025_JUNE.json').status==404
 assert page.request.get(BASE+'/test-import-template.json').ok
 assert not errors,errors
 browser.close()
 print('PASS admin file selection, validation, taxonomy approval, engine preview, private draft/resume, publication, recovery download, archive/restore, auth and responsive layout; actual isolated PostgreSQL RPCs.')
