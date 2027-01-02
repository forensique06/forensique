import base64,json,time,uuid,threading,hashlib,os,urllib.request,urllib.error
from http.server import ThreadingHTTPServer,BaseHTTPRequestHandler
from urllib.parse import urlparse,parse_qs
U='10000000-0000-0000-0000-000000000001'
def b64(x):return base64.urlsafe_b64encode(json.dumps(x).encode()).decode().rstrip('=')
TOKEN=b64({'alg':'HS256','typ':'JWT'})+'.'+b64({'sub':U,'role':'authenticated','aud':'authenticated','exp':int(time.time())+7200})+'.'+'c2ln'
USER={'id':U,'aud':'authenticated','role':'authenticated','email':'fixture@example.invalid','app_metadata':{},'user_metadata':{},'created_at':'2025-01-01T00:00:00Z'}
now=lambda:time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime())
unit='40000000-0000-0000-0000-000000000001'
unit2='40000000-0000-0000-0000-000000000002'
unit10='40000000-0000-0000-0000-000000000010'
Q=[{'id':str(uuid.UUID(int=i+100)),'question_code':f'Q{i}','question_text':f'Synthetic question {i}', 'status':'published','unit_id':[unit,unit2,unit10][i%3],'content_format':'plain','is_negative_framing':False,'answer_status':'valid','passage_id':None,'difficulty':'medium','topic_id':None,'subtopic_id':None} for i in range(1,3276)]
QMAP={q['id']:q for q in Q}
DB={'question_options':[{'id':q['id']+'-'+o.lower(),'question_id':q['id'],'option_id':o,'option_text':'Option '+o,'sort_order':i} for q in Q for i,o in enumerate(['A','B'],1)],'question_statements':[],'question_match_items':[],'passages':[],'exams':[],'answers':[{'question_id':q['id'],'correct_option_id':'A'} for q in Q],'profiles':[{'id':U,'role':'admin','full_name':'Fixture Admin'}],'subscriptions':[],'units':[{'id':unit,'name':'Unit 1','sort_order':1},{'id':unit2,'name':'Unit 2','sort_order':2},{'id':unit10,'name':'Unit 10','sort_order':10}],'topics':[],'subtopics':[],'questions':Q,'tests':[],'test_questions':[],'test_attempts':[],'attempt_responses':[],'bookmarks':[]}
P=[
 {'id':'fixture-test-series','name':'Test Series','price_paise':19900,'duration_days':30,'features':{'tests':True,'notes':False},'billing_type':'recurring','sort_order':1,'is_active':True,'is_purchasable':True},
 {'id':'fixture-three-month','name':'Test Series - 3 Months','price_paise':49900,'duration_days':90,'features':{'tests':True,'notes':False},'billing_type':'one_time','sort_order':2,'is_active':True,'is_purchasable':True},
 {'id':'fixture-notes','name':'Notes','price_paise':9900,'duration_days':30,'features':{'tests':False,'notes':True},'billing_type':'recurring','sort_order':3,'is_active':True,'is_purchasable':False},
 {'id':'fixture-combined','name':'Combined','price_paise':24900,'duration_days':30,'features':{'tests':True,'notes':True},'billing_type':'recurring','sort_order':4,'is_active':True,'is_purchasable':False},
]
DB['plans']=P
DB['admin_import_jobs']=[]
lock=threading.RLock()
failures={}
# Admin browser tests delegate normalized import RPCs to the real local SQL
# migration, and mirror committed synthetic content into the REST fixture.
BRIDGE=os.environ.get('ADMIN_IMPORT_SQL_BRIDGE')
def bridge(path,payload=None):
 req=urllib.request.Request(BRIDGE+path,data=json.dumps(payload).encode() if payload is not None else None,headers={'Content-Type':'application/json'})
 try:
  with urllib.request.urlopen(req,timeout=45) as r:return r.status,json.load(r)
 except urllib.error.HTTPError as e:return e.code,json.load(e)
def sync_import_rows():
 status,state=bridge('/state')
 if status!=200:raise Exception('fixture SQL state unavailable')
 imported_tests={t['id'] for t in state['tests']}
 imported_questions={q['id'] for q in state['questions']}
 for table,values in state.items():
  if table=='admin_import_jobs':
   DB[table]=values;continue
  if table=='test_questions':
   DB[table]=[r for r in DB[table] if r['test_id'] not in imported_tests]+values;continue
  if table in ('question_options','question_statements','question_match_items','answers'):
   DB[table]=[r for r in DB[table] if r['question_id'] not in imported_questions]+values;continue
  if table=='units':
   existing_ids={r['id'] for r in DB[table]};used={r.get('unit_id') for r in state['questions']}
   values=[r for r in values if r['id'] in existing_ids or r['id'] in used]
  ids={r['id'] for r in values}
  DB[table][:]=[r for r in DB[table] if r['id'] not in ids]+values
  if table=='questions':QMAP.update({r['id']:r for r in values})
def match(r,args):
 for k,vs in args.items():
  if k in ('select','order','offset','limit','on_conflict'):continue
  for v in vs:
   if k=='or':
    options=v.strip('()').split(',')
    if not any(match(r,{part.split('.',1)[0]:[part.split('.',1)[1]]}) for part in options):return False
    continue
   value=r.get(k)
   if k.startswith('test_attempts.'):
    parent=next((a for a in DB['test_attempts'] if a['id']==r.get('attempt_id')), {})
    value=parent.get(k.split('.')[1])
   if v=='not.is.null' and value is None:return False
   if v=='is.null' and value is not None:return False
   if v.startswith('eq.') and str(value).lower()!=v[3:].lower():return False
   if v.startswith('neq.') and str(value).lower()==v[4:].lower():return False
   if v.startswith('in.(') and str(r.get(k)) not in v[4:-1].split(','):return False
 return True
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def send(self,status=200,data=None,extra={}):
  self.send_response(status);self.send_header('Access-Control-Allow-Origin','*');self.send_header('Access-Control-Allow-Methods','GET,HEAD,POST,PATCH,DELETE,OPTIONS')
  self.send_header('Access-Control-Allow-Headers','*');self.send_header('Access-Control-Expose-Headers','Content-Range, Range-Unit')
  self.send_header('Content-Type','application/json')
  for k,v in extra.items():self.send_header(k,v)
  body=b'' if data is None or self.command=='HEAD' else json.dumps(data).encode()
  self.send_header('Content-Length',str(len(body)));self.end_headers()
  if body:self.wfile.write(body)
 def do_OPTIONS(self):self.send(204)
 def do_GET(self):self.handle_req()
 def do_HEAD(self):self.handle_req()
 def do_POST(self):self.handle_req()
 def do_PATCH(self):self.handle_req()
 def do_DELETE(self):self.handle_req()
 def handle_req(self):
  try:
   p=urlparse(self.path);args=parse_qs(p.query);method=self.command
   length=int(self.headers.get('Content-Length','0'));payload=json.loads(self.rfile.read(length)) if length else None
   if p.path=='/auth/v1/token':return self.send(data={'access_token':TOKEN,'token_type':'bearer','expires_in':7200,'refresh_token':'fixture-refresh','user':USER})
   if p.path=='/auth/v1/user':return self.send(data=USER)
   if p.path=='/auth/v1/logout':return self.send(204)
   if p.path.startswith('/rest/v1/rpc/admin_import_') and BRIDGE:
    with lock:
     status,data=bridge('/rpc/'+p.path.split('/')[-1],payload)
     if status==200 and p.path!='/rest/v1/rpc/admin_import_inspect':sync_import_rows()
     return self.send(status,data)
   if p.path=='/rest/v1/rpc/finalize_attempt':
    with lock:
     a=next(a for a in DB['test_attempts'] if a['id']==payload['p_attempt_id'])
     rows=[r for r in DB['attempt_responses'] if r['attempt_id']==a['id']]
     answer_map={r['question_id']:r['correct_option_id'] for r in DB['answers']}
     for r in rows:r['is_correct']=True if QMAP[r['question_id']]['answer_status']=='dropped' else None if not r.get('selected_option_id') else r['selected_option_id']==answer_map.get(r['question_id'])
     n=sum(r['is_correct'] is True for r in rows);bad=sum(r['is_correct'] is False for r in rows);skip=len(rows)-n-bad
     test=next(t for t in DB['tests'] if t['id']==a['test_id']);marks=test.get('marks_per_question',2);score=n*marks-bad*marks/2 if test.get('negative_marking') else n*marks
     a.update(status='auto_submitted' if payload.get('p_auto') else 'submitted',score=score,correct_count=n,incorrect_count=bad,unattempted_count=skip,time_taken_seconds=10,submitted_at=now())
    return self.send(data={'ok':True,'score':score,'correct':n,'incorrect':bad,'unattempted':skip})
   if p.path=='/fixture/expire':
    DB['test_attempts'][-1]['started_at']='2000-01-01T00:00:00Z'
    return self.send(data={'ok':True})
   if p.path=='/fixture/fail':
    failures.update(payload or {})
    return self.send(data=failures)
   if p.path=='/fixture/account':
    with lock:
     role=payload.get('role','student');kind=payload.get('kind','free')
     DB['profiles'][0].update(role=role,full_name='Fixture Administrator' if role=='admin' else 'Fixture Student')
     def make_sub(kind,owner=U):
      plan=P[1] if kind=='one_time' else P[2] if kind=='notes' else P[3] if kind=='combined' else P[0]
      future=time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime(time.time()+86400*30))
      expires='2000-01-01T00:00:00Z' if kind=='expired' else future
      return {'id':str(uuid.uuid4()),'user_id':owner,'status':'expired' if kind=='expired' else 'past_due' if kind=='past_due' else 'created' if kind=='created' else 'cancelled' if kind=='cancelled' else 'active','created_at':now(),'started_at':now(),'expires_at':expires,'cancel_at_period_end':kind in ('scheduled','cancelled'),'razorpay_subscription_id':None if kind=='one_time' else 'fixture-subscription','plans':plan}
     DB['subscriptions']=[make_sub('active','10000000-0000-0000-0000-000000000002')]
     if kind!='free':DB['subscriptions'].append(make_sub(kind))
     test_id='50000000-0000-0000-0000-000000000010'
     if not any(t['id']==test_id for t in DB['tests']):
      DB['tests'].append({'id':test_id,'title':'Fixture premium exam','status':'published','created_at':now(),'created_by':None,'is_user_generated':False,'test_type':'previous_year','is_premium':True,'total_questions':20,'duration_minutes':20})
    return self.send(data={'ok':True})
   if p.path=='/fixture/schedule-cancellation':
    with lock:
     for s in DB['subscriptions']:
      if s['user_id']==U:s['cancel_at_period_end']=True
    return self.send(data={'ok':True})
   if p.path=='/fixture/paper-range':
    with lock:
     ids=[str(uuid.UUID(int=80000+i)) for i in range(4)]
     for i,(year,session) in enumerate([(2015,'DEC'),(2020,'June'),(2025,'January'),(2018,'June')]):
      DB['exams'].append({'id':ids[i],'year':year,'session':session,'exam_date':'2020-09-25' if i==1 else None})
      if i<3:
       DB['tests'].append({'id':str(uuid.UUID(int=81000+i)),'exam_id':ids[i],'test_id':f'fixture_{year}','title':f'{session} {year} — Paper II','status':'published','created_at':now(),'created_by':None,'is_user_generated':False,'test_type':'previous_year','is_premium':False,'total_questions':[500,2000,750][i],'duration_minutes':30,'marks_per_question':2})
     topic=str(uuid.UUID(int=82000))
     DB['topics'].append({'id':topic,'unit_id':unit,'name':'Fixture topic'})
     for i,q in enumerate(Q):
      q['exam_id']=ids[0] if i<500 else ids[1] if i<2500 else ids[2] if i<3250 else None
      if q['unit_id']==unit:q['topic_id']=topic
      q['difficulty']='easy' if i%2==0 else 'medium'
     return self.send(data={'expected_combined':sum(q['exam_id']==ids[1] and q['unit_id']==unit and q['topic_id']==topic and q['difficulty']=='easy' for q in Q)})
   if p.path=='/fixture/paper-range-report':
    with lock:
     t=next(t for t in reversed(DB['tests']) if t['is_user_generated'])
     members=[r for r in DB['test_questions'] if r['test_id']==t['id']]
     rows=[QMAP[r['question_id']] for r in members]
     return self.send(data={'title':t['title'],'range':t.get('paper_range'),'count':len(rows),'unique':len({q['id'] for q in rows}),'exam_ids':sorted({q['exam_id'] for q in rows if q.get('exam_id')}),'expected_exam_id':str(uuid.UUID(int=80001))})
   if p.path=='/fixture/dashboard-management':
    with lock:
     other='10000000-0000-0000-0000-000000000002'
     for i in range(12):
      month=['June','December','January','August'][i%4];year=2025-i//4
      DB['tests'].append({'id':str(uuid.UUID(int=60000+i)),'title':f'UGC NET {month} {year}', 'status':'published','created_at':now(),'created_by':None,'is_user_generated':False,'test_type':'previous_year','is_premium':i%2==1,'total_questions':20,'duration_minutes':20,'marks_per_question':2})
     for i in range(9):
      id=str(uuid.UUID(int=61000+i))
      DB['tests'].append({'id':id,'title':f'Practice {i+1}' if i<8 else 'Other user private', 'status':'published','created_at':f'2025-01-{i+1:02d}T00:00:00Z','created_by':U if i<8 else other,'is_user_generated':True,'test_type':'custom','is_premium':True,'total_questions':3,'duration_minutes':3,'marks_per_question':2})
      # Tests contain a single unit and a real manifest. Titles intentionally do not mention units.
      questions=[q for q in Q if q['unit_id']==[unit,unit2,unit10][i%3]][:3]
      DB['test_questions'].extend({'test_id':id,'question_id':q['id'],'position':j+1} for j,q in enumerate(questions))
     for i in range(24):
      id=str(uuid.UUID(int=62000+i));testid=str(uuid.UUID(int=61000+(i%8 if i<23 else 8)))
      status='in_progress' if i==22 else 'auto_submitted' if i==21 else 'submitted'
      DB['test_attempts'].append({'id':id,'test_id':testid,'user_id':U if i<23 else other,'status':status,'started_at':f'2025-02-{i+1:02d}T00:00:00Z','submitted_at':None if status=='in_progress' else f'2025-02-{i+1:02d}T00:01:00Z','score':2,'correct_count':1,'incorrect_count':1,'unattempted_count':1,'time_taken_seconds':60})
      questions=[r for r in DB['test_questions'] if r['test_id']==testid]
      for j,q in enumerate(questions):
       DB['attempt_responses'].append({'attempt_id':id,'question_id':q['question_id'],'selected_option_id':'A' if j==0 else 'B' if j==1 and status!='in_progress' else None,'is_correct':True if j==0 and status!='in_progress' else False if j==1 and status!='in_progress' else None,'time_spent_seconds':10})
    return self.send(data={'ok':True})
   if p.path=='/fixture/dashboard':
    with lock:
     for i,title,year,owner,is_custom in [(1,'Public 2025',2025,None,False),(2,'Public 2024',2024,None,False),(3,'Unit 1 · 20 Q',None,U,True),(4,'Other user custom',None,'10000000-0000-0000-0000-000000000002',True)]:
      DB['tests'].append({'id':str(uuid.UUID(int=i+50000)),'title':title,'year':year,'exam_year':year,'status':'published','created_at':'2024-01-01T00:00:00Z','created_by':owner,'is_user_generated':is_custom,'test_type':'custom' if is_custom else 'previous_year','is_premium':False,'total_questions':20,'duration_minutes':20})
    return self.send(data={'ok':True})
   if p.path=='/fixture/results':
    with lock:
     testid=str(uuid.UUID(int=84100));attemptid=str(uuid.UUID(int=84101))
     years=[2025,2020,2015];ids=[str(uuid.UUID(int=84000+i)) for i in range(3)]
     DB['exams'].extend({'id':id,'year':year,'session':'June'} for id,year in zip(ids,years))
     for j,u in enumerate([unit,unit2,unit10]):
      topic_id=str(uuid.UUID(int=84200+j))
      DB['topics'].append({'id':topic_id,'name':'Review topic '+str(j+1),'unit_id':u})
      for i,q in enumerate(Q[:100]):
       q['exam_id']=ids[i%3]
       if q['unit_id']==u:q['topic_id']=topic_id
     Q[2]['answer_status']='dropped';DB['answers'][2]['correct_option_id']=None
     Q[0]['explanation']='Synthetic explanation for review.'
     Q[3]['content_format']='statement_based'
     DB['tests'].append({'id':testid,'title':'June 2025 — Paper II','is_user_generated':False,'status':'published','test_type':'previous_year','is_premium':False,'total_questions':100,'duration_minutes':120,'marks_per_question':2,'negative_marking':False,'created_at':now()})
     DB['test_questions'].extend({'test_id':testid,'question_id':q['id'],'sequence_number':i+1} for i,q in enumerate(Q[:100]))
     DB['test_attempts'].append({'id':attemptid,'user_id':U,'test_id':testid,'status':'submitted','started_at':'2027-01-01T10:00:00Z','submitted_at':'2027-01-01T10:03:46Z','score':6,'correct_count':3,'incorrect_count':9,'unattempted_count':88,'time_taken_seconds':226})
     for i,q in enumerate(Q[:100]):
      selected=None if i==2 or i>=12 else 'A' if i in (1,4) else 'B'
      DB['attempt_responses'].append({'attempt_id':attemptid,'question_id':q['id'],'selected_option_id':selected,'is_correct':None if i>=12 else i in (1,2,4),'status':'answered_and_marked' if i==4 else 'marked_for_review' if i==20 else 'answered' if selected else 'not_visited'})
     return self.send(data={'attempt_id':attemptid,'test_id':testid,'token':TOKEN})
   if p.path=='/fixture/results-report':
    with lock:
     aid=str(uuid.UUID(int=84101))
     a=next(a for a in DB['test_attempts'] if a['id']==aid)
     responses=[r for r in DB['attempt_responses'] if r['attempt_id']==aid]
     fingerprint=hashlib.sha256(json.dumps([a,responses],sort_keys=True).encode()).hexdigest()
     tests=[t for t in DB['tests'] if t['is_user_generated']]
     return self.send(data={'source_fingerprint':fingerprint,'source_score':a['score'],'expected':[r['question_id'] for r in responses if r['is_correct'] is False],'custom':[{**t,'members':[r['question_id'] for r in sorted(DB['test_questions'],key=lambda r:r['sequence_number']) if r['test_id']==t['id']]} for t in tests],'attempts':len(DB['test_attempts'])})
   if p.path=='/fixture/engine':
    with lock:
     years=[2025,2015,2020];ids=[str(uuid.UUID(int=83000+i)) for i in range(3)]
     DB['exams'].extend({'id':id,'year':year,'session':'June'} for id,year in zip(ids,years))
     for i,q in enumerate(Q[:1100]):q['exam_id']=ids[i%3]
     Q[1]['content_format']='arrangement';Q[2]['content_format']='statement_based';Q[3]['content_format']='match_following'
     Q[2]['is_negative_framing']=True
     for i,q in enumerate(Q[:4]):
      DB['question_options'].extend({'id':q['id']+'-'+o.lower(),'question_id':q['id'],'option_id':o,'option_text':'Option '+o,'sort_order':j} for j,o in enumerate(['C','D'],3))
     DB['question_statements'].extend({'id':'stmt'+str(j),'question_id':Q[2]['id'],'label':str(j),'text':'Statement '+str(j),'sort_order':j} for j in range(1,3))
     DB['question_match_items'].extend({'id':'item'+side+str(j),'question_id':Q[3]['id'],'label':str(j),'text':side+' item '+str(j),'side':side,'sort_order':j} for side in ['left','right'] for j in range(1,3))
     passage_id=str(uuid.UUID(int=83010))
     Q[4]['passage_id']=passage_id;DB['passages'].append({'id':passage_id,'passage_label':'Read the passage','passage_text':'Synthetic passage for rendering.'})
     testid=str(uuid.UUID(int=83100))
     DB['tests'].append({'id':testid,'title':'All units · 1100 Q','is_user_generated':True,'created_by':U,'status':'published','test_type':'custom','is_premium':False,'total_questions':1100,'duration_minutes':1100,'marks_per_question':2,'negative_marking':False,'created_at':now(),'paper_range':{'mode':'year','from':2015,'to':2025}})
     DB['test_questions'].extend({'test_id':testid,'question_id':q['id'],'sequence_number':i+1} for i,q in enumerate(Q[:1100]))
     return self.send(data={'test_id':testid})
   if p.path=='/fixture/response-report':
    with lock:
     a=DB['test_attempts'][-1]
     members=sorted([r for r in DB['test_questions'] if r['test_id']==a['test_id']],key=lambda r:r['sequence_number'])
     resp={r['question_id']:r for r in DB['attempt_responses'] if r['attempt_id']==a['id']}
     return self.send(data={'attempt_status':a['status'],'started_at':a['started_at'],'responses':[{'sequence':r['sequence_number'],'status':resp[r['question_id']]['status'],'selected':resp[r['question_id']]['selected_option_id'],'year':next((e['year'] for e in DB['exams'] if e['id']==QMAP[r['question_id']].get('exam_id')),None)} for r in members]})
   if p.path=='/fixture/check':
    return self.send(data={**{k:len(v) for k,v in DB.items()},'attempt_statuses':[a['status'] for a in DB['test_attempts']]})
   if not p.path.startswith('/rest/v1/'):return self.send(404,{'error':'unknown route'})
   table=p.path.split('/')[-1]
   with lock:
    rows=DB.setdefault(table,[]);matched=[r for r in rows if match(r,args)]
    if method in ('GET','HEAD'):
     if table=='questions' and method=='HEAD' and failures.get('count'):
      return self.send(500,{'message':'fixture count failure'})
     if table=='subscriptions' and failures.get('subscription'):
      return self.send(500,{'message':'fixture subscription read failed'})
     order=args.get('order',[''])[0]
     for key in reversed([o.split('.')[0] for o in order.split(',') if o]):
      matched.sort(key=lambda r:str(r.get(key,'')) if not isinstance(r.get(key),int) else r[key])
     total=len(matched);offset=int(args.get('offset',[0])[0]);lim=int(args.get('limit',[137])[0])
     if 'Range' in self.headers:
      offset,finish=map(int,self.headers['Range'].split('-'));lim=finish-offset+1
     matched=matched[offset:offset+min(137,lim)]
     sel=args.get('select',['*'])[0];data=[]
     if table=='questions' and 'question_text' in sel:
      key='review' if 'explanation' in sel else 'content'
      if failures.get(key):
       return self.send(500,{'message':'canceling statement due to statement timeout','code':'57014'})
     if table=='test_questions' and failures.get('manifest'):
      return self.send(500,{'message':'canceling statement due to statement timeout','code':'57014'})
     for r in matched:
      x=dict(r)
      if table=='test_attempts' and 'tests(' in sel:x['tests']=next((t for t in DB['tests'] if t['id']==r['test_id']),None)
      if table=='attempt_responses' and ('test_attempts!inner' in sel or 'questions(' in sel):x['questions']=QMAP[r['question_id']]
      if table=='test_questions' and 'questions(' in sel:
       q=dict(QMAP[r['question_id']]); q.update(question_options=[{'id':q['id']+'-a','option_id':'A','option_text':'Option A','sort_order':1},{'id':q['id']+'-b','option_id':'B','option_text':'Option B','sort_order':2}],question_statements=[],question_match_items=[],passages=None)
       if 'answers(*)' in sel:q.update(answers={'question_id':q['id'],'correct_option_id':'A'},units={'name':'Unit 1'},topics=None,subtopics=None)
       x['questions']=q
      data.append(x)
     cr=f'{offset}-{offset+len(data)-1}/{total}' if data else f'*/{total}'
     if 'vnd.pgrst.object' in self.headers.get('Accept',''):
      return self.send(data=data[0] if data else None,extra={'Content-Range':cr})
     return self.send(data=data,extra={'Content-Range':cr})
    if method=='POST':
     if table=='test_questions' and failures.get('practice_membership'):return self.send(500,{'message':'fixture practice membership failure'})
     batch=payload if isinstance(payload,list) else [payload]
     added=[]
     for r in batch:
      r=dict(r)
      conflict=args.get('on_conflict',[''])[0].split(',')
      if conflict!=[''] and 'resolution=merge-duplicates' in self.headers.get('Prefer',''):
       existing=next((x for x in rows if all(x.get(k)==r.get(k) for k in conflict)),None)
       if existing is not None:
        existing.update(r);added.append(existing)
        if table=='questions':QMAP[existing['id']]=existing
        continue
      if table in ('tests','test_attempts','exams','questions','question_options'):r.setdefault('id',str(uuid.uuid4()))
      if table=='tests':
       r.setdefault('created_at',now());r.setdefault('created_by',None);r.setdefault('is_user_generated',False)
      if table=='test_attempts':r.setdefault('started_at',now())
      if table=='questions':QMAP[r['id']]=r
      if table=='attempt_responses':
       if any(x['attempt_id']==r['attempt_id'] and x['question_id']==r['question_id'] for x in rows):continue
       r.update(status='not_visited',selected_option_id=None,is_correct=None)
      rows.append(r);added.append(r)
     if 'return=representation' in self.headers.get('Prefer',''):
      return self.send(201,added[0] if 'vnd.pgrst.object' in self.headers.get('Accept','') else added)
     return self.send(201)
    if method=='PATCH':
     if table=='admin_import_jobs' and BRIDGE and payload.get('status')=='discarded':
      if not matched:return self.send(data=None)
      status,data=bridge('/discard',{'id':matched[0]['id'],'actor_id':matched[0]['actor_id']})
      if status==200:sync_import_rows()
      return self.send(status,data)
     if table=='attempt_responses' and failures.get('save'):
      return self.send(503,{'message':'fixture save connection failure'})
     for r in matched:r.update(payload)
     if 'return=representation' in self.headers.get('Prefer',''):
      return self.send(data=matched[0] if matched and 'vnd.pgrst.object' in self.headers.get('Accept','') else matched)
     return self.send(204)
    if method=='DELETE':
     DB[table]=[r for r in rows if r not in matched]
     if table=='tests':DB['test_questions']=[r for r in DB['test_questions'] if r['test_id'] not in {t['id'] for t in matched}]
     return self.send(204)
  except Exception as e:
   print(e,flush=True)
   return self.send(500,{'message':str(e)})
ThreadingHTTPServer(('127.0.0.1',54321),Handler).serve_forever()
