-- Private administrator staging and audit. No existing content or scores are
-- rewritten by this migration. All RPCs are service-role only, SECURITY INVOKER.
create table public.admin_import_jobs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null,
  created_at timestamptz not null default now(),
  completed_at timestamptz,
  status text not null default 'draft' check (status in ('draft','published','discarded','archived','restored')),
  mode text not null check (mode in ('new','update','archive','restore')),
  filename text,
  test_id text not null,
  title text not null,
  premium boolean not null default true,
  approve_taxonomy boolean not null default false,
  draft_key text,
  fingerprint text,
  payload jsonb,
  report jsonb not null default '{}'::jsonb,
  backup jsonb,
  result jsonb
);
create unique index admin_import_draft_key_idx on public.admin_import_jobs(draft_key) where status in ('draft','published') and draft_key is not null;
create index admin_import_history_idx on public.admin_import_jobs(created_at desc,id);
alter table public.admin_import_jobs enable row level security;
revoke all on public.admin_import_jobs from public,anon,authenticated;
grant select,insert,update on public.admin_import_jobs to service_role;

create function public.admin_import_assert_actor(p_actor uuid) returns void
language plpgsql security invoker set search_path = ''
as $$
begin
  if not exists(select 1 from public.profiles where id=p_actor and role='admin') then
    raise exception 'Administrator access required' using errcode='42501';
  end if;
end;
$$;
revoke all on function public.admin_import_assert_actor(uuid) from public,anon,authenticated;
grant execute on function public.admin_import_assert_actor(uuid) to service_role;

-- Canonical comparison uses the current content, not the historical score.
-- It ignores database-generated child IDs so an identical reimport is a no-op.
create function public.admin_import_question_value(p_id uuid) returns jsonb
language sql stable security invoker set search_path = ''
as $$
 select jsonb_build_object(
 'question_code',q.question_code,'question_number',q.question_number,'question_text',q.question_text,
 'content_format',q.content_format,'answer_status',q.answer_status,'correct_option_label',a.correct_option_id,
 'options',coalesce((select jsonb_agg(jsonb_build_object('option_id',o.option_id,'option_text',o.option_text) order by o.option_id) from public.question_options o where o.question_id=q.id),'[]'::jsonb),
 'statements',coalesce((select jsonb_agg(jsonb_build_object('label',s.label,'text',s.text) order by s.sort_order,s.label) from public.question_statements s where s.question_id=q.id),'[]'::jsonb),
 'match_left',coalesce((select jsonb_agg(jsonb_build_object('label',m.label,'text',m.text) order by m.sort_order,m.label) from public.question_match_items m where m.question_id=q.id and m.side='left'),'[]'::jsonb),
 'match_right',coalesce((select jsonb_agg(jsonb_build_object('label',m.label,'text',m.text) order by m.sort_order,m.label) from public.question_match_items m where m.question_id=q.id and m.side='right'),'[]'::jsonb),
 'passage_id',p.passage_code,'unit',u.name,'topic',t.name,'subtopic',s.name,'explanation',q.explanation,'difficulty',q.difficulty,'is_negative_framing',q.is_negative_framing)
 from public.questions q left join public.answers a on a.question_id=q.id left join public.passages p on p.id=q.passage_id
 left join public.units u on u.id=q.unit_id left join public.topics t on t.id=q.topic_id left join public.subtopics s on s.id=q.subtopic_id
 where q.id=p_id;
$$;
revoke all on function public.admin_import_question_value(uuid) from public,anon,authenticated;
grant execute on function public.admin_import_question_value(uuid) to service_role;

create function public.admin_import_plan(p_actor uuid,p_payload jsonb,p_mode text,p_premium boolean)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
 t public.tests%rowtype; e public.exams%rowtype; q public.questions%rowtype; pass public.passages%rowtype;
 v jsonb; old_value jsonb; desired jsonb; fields jsonb; changes jsonb:='[]'; conflicts jsonb:='[]'; taxonomy jsonb:='[]'; removed jsonb:='[]'; passage_changes jsonb:='[]';
 snapshot jsonb; report jsonb; related_ids uuid[]; incoming_codes text[]; existing_codes text[]; memberships jsonb; new_count int:=0; updated_count int:=0; same_count int:=0;
 u uuid; topic uuid; subtopic uuid; affected_attempts int:=0; shared int; tried int; metadata_changed boolean:=false; membership_changed boolean:=false;
 changed_passages text[]:='{}'; action text; new_tax jsonb; count_match int; actual_premium boolean; title_collision boolean:=false;
begin
 perform public.admin_import_assert_actor(p_actor);
 if p_mode not in ('new','update') or p_premium is null or jsonb_typeof(p_payload)<>'object'
   or jsonb_typeof(p_payload->'questions')<>'array' or jsonb_array_length(p_payload->'questions') not between 1 and 3375
   or jsonb_array_length(p_payload->'questions')<>(p_payload->>'total_questions')::int
   or p_payload->>'test_type' not in ('previous_year','topic_wise','full_mock') then
   raise exception 'Invalid normalized import payload';
 end if;
 select * into t from public.tests where test_id=p_payload->>'test_id';
 if t.id is not null then
   select * into e from public.exams where id=t.exam_id;
   select count(*) into affected_attempts from public.test_attempts where test_id=t.id;
 end if;
 actual_premium:=coalesce(t.is_premium,p_premium);
 if p_mode='new' and t.id is not null then conflicts:=conflicts||jsonb_build_array('Test ID already exists. Choose Update existing test.'); end if;
 if p_mode='update' and t.id is null then conflicts:=conflicts||jsonb_build_array('No existing test has this test ID.'); end if;
 if t.id is not null and (t.is_user_generated or t.status not in ('published','archived')) then conflicts:=conflicts||jsonb_build_array('Only existing regular published or archived tests may be updated.'); end if;
 select exists(select 1 from public.tests x where not x.is_user_generated and x.title=p_payload->>'title' and x.id is distinct from t.id) into title_collision;
 if title_collision then conflicts:=conflicts||jsonb_build_array('A different regular test already has this title/session/shift. Resolve the identity before publishing.'); end if;
 if t.id is not null then
   -- Keep existing exam identity and access tier. A metadata conflict is never
   -- silently applied to an exam that may be shared by another paper.
   if e.id is null or e.year is distinct from (p_payload->>'year')::int
      or lower(coalesce(trim(e.session),'')) not in (lower(coalesce(p_payload->>'session','')),lower(left(coalesce(p_payload->>'session',''),3)))
      or e.exam_date is distinct from (p_payload->>'exam_date')::date and p_payload->>'exam_date' is not null then
     conflicts:=conflicts||jsonb_build_array('Exam identity/date differs from the existing paper. Use a new test ID or correct the metadata.');
   end if;
   metadata_changed := t.title is distinct from p_payload->>'title'
     or t.test_type::text is distinct from p_payload->>'test_type'
     or t.total_questions is distinct from (p_payload->>'total_questions')::int
     or t.duration_minutes is distinct from (p_payload->>'duration_minutes')::int
     or t.marks_per_question is distinct from (p_payload->>'marks_per_question')::numeric
     or t.negative_marking is distinct from (p_payload->>'negative_marking')::boolean;
 end if;
 select array_agg(x->>'question_code' order by ord) into incoming_codes from jsonb_array_elements(p_payload->'questions') with ordinality a(x,ord);
 select coalesce(array_agg(que.question_code order by tq.sequence_number,tq.question_id),'{}') into existing_codes
 from public.test_questions tq join public.questions que on que.id=tq.question_id where tq.test_id=t.id;
 membership_changed:=t.id is not null and existing_codes is distinct from incoming_codes;
 select coalesce(jsonb_agg(code order by code),'[]'::jsonb) into removed from unnest(existing_codes) code where not code=any(incoming_codes);
 if affected_attempts>0 and (metadata_changed or membership_changed) then
   conflicts:=conflicts||jsonb_build_array('This test has existing attempts. Membership, order, title, duration and scoring changes are blocked to preserve history.');
 end if;
 select coalesce(array_agg(id),'{}') into related_ids from public.questions where question_code=any(incoming_codes) or question_code=any(existing_codes);

 -- Passages are compared and only edited when every referencing question is
 -- protected by the same ownership/attempt checks as direct question edits.
 for v in select value from jsonb_array_elements(coalesce(p_payload->'passages','[]'::jsonb)) loop
   select * into pass from public.passages where exam_id=e.id and passage_code=v->>'passage_id';
   if pass.id is not null and (pass.passage_text is distinct from v->>'passage_text' or pass.passage_label is distinct from v->>'passage_label') then
     changed_passages:=array_append(changed_passages,v->>'passage_id');
     passage_changes:=passage_changes||jsonb_build_array(v->>'passage_id');
     if exists(select 1 from public.questions z where z.passage_id=pass.id and
       (not(z.question_code=any(incoming_codes)) or exists(select 1 from public.test_questions l where l.question_id=z.id and l.test_id is distinct from t.id)
       or exists(select 1 from public.attempt_responses ar where ar.question_id=z.id)
       or exists(select 1 from public.test_questions l join public.test_attempts a on a.test_id=l.test_id where l.question_id=z.id)
       or exists(select 1 from public.practice_attempts a where a.question_id=z.id))) then
       conflicts:=conflicts||jsonb_build_array('Passage '||(v->>'passage_id')||' is shared, used by an attempt or outside the update; its text cannot be replaced.');
     end if;
   end if;
 end loop;

 for v in select value from jsonb_array_elements(p_payload->'questions') loop
   select * into q from public.questions where question_code=v->>'question_code';
   select id into u from public.units where name=v->>'unit' and name ~ '^Unit ([1-9]|10)$';
   if u is null then conflicts:=conflicts||jsonb_build_array((v->>'question_code')||': unit is not one of the ten existing units.'); end if;
   topic:=null;subtopic:=null;
   if v->>'topic' is not null then
     select count(*) into count_match from public.topics where unit_id=u and lower(trim(name))=lower(trim(v->>'topic'));
     select id into topic from public.topics where unit_id=u and name=v->>'topic';
     if topic is null and count_match>0 then conflicts:=conflicts||jsonb_build_array((v->>'question_code')||': topic differs only by case/spacing; use the existing exact name.'); end if;
     if topic is null and count_match=0 then
       new_tax:=jsonb_build_object('kind','topic','unit',v->>'unit','topic',v->>'topic');
       if not taxonomy @> jsonb_build_array(new_tax) then taxonomy:=taxonomy||jsonb_build_array(new_tax); end if;
     end if;
   end if;
   if v->>'subtopic' is not null then
     select count(*) into count_match from public.subtopics where topic_id=topic and lower(trim(name))=lower(trim(v->>'subtopic'));
     select id into subtopic from public.subtopics where topic_id=topic and name=v->>'subtopic';
     if subtopic is null and count_match>0 then conflicts:=conflicts||jsonb_build_array((v->>'question_code')||': subtopic differs only by case/spacing; use the existing exact name.'); end if;
     if subtopic is null and count_match=0 then
       new_tax:=jsonb_build_object('kind','subtopic','unit',v->>'unit','topic',v->>'topic','subtopic',v->>'subtopic');
       if not taxonomy @> jsonb_build_array(new_tax) then taxonomy:=taxonomy||jsonb_build_array(new_tax); end if;
     end if;
   end if;
   if q.id is null then
     new_count:=new_count+1;action:='new';fields:='[]';shared:=0;tried:=0;
   else
     select count(*) into shared from public.test_questions where question_id=q.id and test_id is distinct from t.id;
     select (select count(*) from public.attempt_responses where question_id=q.id)
       +(select count(*) from public.practice_attempts where question_id=q.id)
       +(select count(*) from public.test_questions l join public.test_attempts a on a.test_id=l.test_id where l.question_id=q.id and not exists(select 1 from public.attempt_responses ar where ar.attempt_id=a.id and ar.question_id=q.id)) into tried;
     old_value:=public.admin_import_question_value(q.id);
     desired:=v||jsonb_build_object('difficulty',coalesce(v->>'difficulty',q.difficulty));
     select coalesce(jsonb_agg(key order by key),'[]'::jsonb) into fields from jsonb_object_keys(desired) key where desired->key is distinct from old_value->key;
     if q.status<>'published' then fields:=fields||jsonb_build_array('status'); end if;
     if v->>'passage_id'=any(changed_passages) then fields:=fields||jsonb_build_array('passage_text'); end if;
     if p_mode='new' or not(q.question_code=any(existing_codes)) or q.exam_id is distinct from e.id then
       conflicts:=conflicts||jsonb_build_array((v->>'question_code')||': question ID already belongs to another import or exam. Use a unique code.');
     end if;
     if jsonb_array_length(fields)>0 then
       action:='changed';updated_count:=updated_count+1;
       if shared>0 or tried>0 then conflicts:=conflicts||jsonb_build_array((v->>'question_code')||': changes would affect another test or existing attempt. Create a separately versioned paper instead.'); end if;
       if exists(select 1 from public.answers where question_id=q.id and (scoring_type<>'single_correct' or cardinality(correct_option_ids)>0)) then
         conflicts:=conflicts||jsonb_build_array((v->>'question_code')||': existing scoring type cannot be changed by this importer.');
       end if;
     else action:='unchanged';same_count:=same_count+1;
     end if;
   end if;
   changes:=changes||jsonb_build_array(jsonb_build_object('code',v->>'question_code','action',action,'fields',fields,'other_tests',shared,'attempt_references',tried));
 end loop;

 -- Prevent two new taxonomy strings that differ only by case in the same file.
 if exists(select 1 from jsonb_array_elements(taxonomy) a, jsonb_array_elements(taxonomy) b
   where a.value<>b.value and lower(a.value::text)=lower(b.value::text)) then
   conflicts:=conflicts||jsonb_build_array('New taxonomy entries differ only by case. Use one consistent spelling.');
 end if;
 -- Exact pre-change rows for affected content, never user response or profile data.
 -- The plan fingerprint also covers membership, attempts, conflicts and taxonomy.
 select jsonb_build_object(
   'test',case when t.id is null then null else to_jsonb(t) end,
   'exam',case when e.id is null then null else to_jsonb(e) end,
   'test_questions',coalesce((select jsonb_agg(to_jsonb(l) order by test_id,sequence_number,question_id) from public.test_questions l where test_id=t.id or question_id=any(related_ids)),'[]'::jsonb),
   'questions',coalesce((select jsonb_agg(to_jsonb(z) order by id) from public.questions z where id=any(related_ids)),'[]'::jsonb),
   'question_options',coalesce((select jsonb_agg(to_jsonb(z) order by id) from public.question_options z where question_id=any(related_ids)),'[]'::jsonb),
   'question_statements',coalesce((select jsonb_agg(to_jsonb(z) order by id) from public.question_statements z where question_id=any(related_ids)),'[]'::jsonb),
   'question_match_items',coalesce((select jsonb_agg(to_jsonb(z) order by id) from public.question_match_items z where question_id=any(related_ids)),'[]'::jsonb),
   'answers',coalesce((select jsonb_agg(to_jsonb(z) order by question_id) from public.answers z where question_id=any(related_ids)),'[]'::jsonb),
   'passages',coalesce((select jsonb_agg(to_jsonb(z) order by id) from public.passages z where exam_id=e.id),'[]'::jsonb),
   'taxonomy',jsonb_build_object('units',(select jsonb_agg(to_jsonb(z) order by id) from public.units z),
       'topics',(select jsonb_agg(to_jsonb(z) order by id) from public.topics z),
       'subtopics',(select jsonb_agg(to_jsonb(z) order by id) from public.subtopics z))
 ) into snapshot;
 report:=jsonb_build_object('conflicts',conflicts,'items',changes,'new_taxonomy',taxonomy,'removed',removed,'passage_changes',passage_changes,
    'new',new_count,'changed',updated_count,'unchanged',same_count,'metadata_changed',metadata_changed,'membership_changed',membership_changed,
    'existing_attempts',affected_attempts,'premium',actual_premium,'existing_test_id',t.id,'existing_status',t.status,
    'affected_regular_tests',(select count(distinct l.test_id) from public.test_questions l join public.tests x on x.id=l.test_id where l.question_id=any(related_ids) and not x.is_user_generated),
    'affected_custom_tests',(select count(distinct l.test_id) from public.test_questions l join public.tests x on x.id=l.test_id where l.question_id=any(related_ids) and x.is_user_generated));
 return jsonb_build_object('report',report,'backup',snapshot,'fingerprint',md5(snapshot::text||report::text||p_payload::text||p_mode||p_premium::text));
end;
$$;
revoke all on function public.admin_import_plan(uuid,jsonb,text,boolean) from public,anon,authenticated;
grant execute on function public.admin_import_plan(uuid,jsonb,text,boolean) to service_role;

create function public.admin_import_inspect(p_actor uuid,p_payload jsonb,p_mode text,p_premium boolean)
returns jsonb language sql security invoker set search_path = ''
as $$ select public.admin_import_plan(p_actor,p_payload,p_mode,p_premium)-'backup'; $$;
revoke all on function public.admin_import_inspect(uuid,jsonb,text,boolean) from public,anon,authenticated;
grant execute on function public.admin_import_inspect(uuid,jsonb,text,boolean) to service_role;

create function public.admin_import_save(p_actor uuid,p_payload jsonb,p_mode text,p_premium boolean,p_approve_taxonomy boolean,p_fingerprint text,p_filename text,p_warnings jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare plan jsonb; rep jsonb; job public.admin_import_jobs%rowtype; key text;
begin
 perform public.admin_import_assert_actor(p_actor);
 plan:=public.admin_import_plan(p_actor,p_payload,p_mode,p_premium);
 rep:=plan->'report';
 if plan->>'fingerprint' is distinct from p_fingerprint then raise exception 'Import changed since validation. Validate again.' using errcode='P0001'; end if;
 if jsonb_array_length(rep->'conflicts')>0 then raise exception 'Resolve conflicts before saving a draft.' using errcode='P0001'; end if;
 if jsonb_array_length(rep->'new_taxonomy')>0 and p_approve_taxonomy is not true then raise exception 'Approve proposed topics and subtopics first.' using errcode='P0001'; end if;
 key:=md5(p_actor::text||p_fingerprint||p_approve_taxonomy::text);
 insert into public.admin_import_jobs(actor_id,mode,filename,test_id,title,premium,approve_taxonomy,draft_key,fingerprint,payload,report)
 values(p_actor,p_mode,left(p_filename,255),p_payload->>'test_id',p_payload->>'title',p_premium,p_approve_taxonomy,key,p_fingerprint,p_payload,rep||jsonb_build_object('warnings',coalesce(p_warnings,'[]')))
 on conflict(draft_key) where status in ('draft','published') and draft_key is not null do nothing returning * into job;
 if job.id is null then select * into job from public.admin_import_jobs where draft_key=key and status in ('draft','published'); end if;
 return jsonb_build_object('id',job.id,'status',job.status,'report',job.report,'result',job.result);
end;
$$;
revoke all on function public.admin_import_save(uuid,jsonb,text,boolean,boolean,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.admin_import_save(uuid,jsonb,text,boolean,boolean,text,text,jsonb) to service_role;

-- Single database transaction: locks prevent concurrent imports/attempt creation
-- from invalidating the plan. Lock timeout instead of blocking student traffic.
create function public.admin_import_publish(p_actor uuid,p_job uuid)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare job public.admin_import_jobs%rowtype; plan jsonb; rep jsonb; p jsonb; v jsonb; t public.tests%rowtype;
 eid uuid; tid uuid; qid uuid; uid uuid; topic uuid; subtopic uuid; pid uuid; seq int:=0; c jsonb; act text; v_result jsonb; key_changed boolean;
begin
 perform public.admin_import_assert_actor(p_actor);
 perform set_config('lock_timeout','2500ms',true);
 -- Serializes all publish/archive operations, without affecting reads.
 perform pg_advisory_xact_lock(87511031);
 select * into job from public.admin_import_jobs where id=p_job and actor_id=p_actor for update;
 if job.id is null then raise exception 'Draft not found.' using errcode='P0001'; end if;
 if job.status='published' then return job.result; end if;
 if job.status<>'draft' then raise exception 'Draft is no longer publishable.' using errcode='P0001'; end if;
 -- Order is fixed. Reads (including test answering/review) remain available.
 lock table public.tests,public.exams,public.units,public.topics,public.subtopics,public.passages,public.questions,
 public.question_options,public.question_statements,public.question_match_items,public.answers,public.test_questions,
 public.test_attempts,public.attempt_responses,public.practice_attempts in share row exclusive mode;
 p:=job.payload;
 plan:=public.admin_import_plan(p_actor,p,job.mode,job.premium);rep:=plan->'report';
 if plan->>'fingerprint' is distinct from job.fingerprint then raise exception 'Database changed since validation. Validate again and save a fresh draft.' using errcode='P0001'; end if;
 if jsonb_array_length(rep->'conflicts')>0 then raise exception 'Import conflicts detected. Nothing was published.' using errcode='P0001'; end if;
 if jsonb_array_length(rep->'new_taxonomy')>0 and not job.approve_taxonomy then raise exception 'Taxonomy approval required.' using errcode='P0001'; end if;
 select * into t from public.tests where test_id=p->>'test_id';
 if t.id is null then
   insert into public.exams(exam_name,subject,paper,session,year,exam_date,agency)
   values(p->>'exam_name',p->>'subject',p->>'paper',p->>'session',(p->>'year')::int,(p->>'exam_date')::date,p->>'agency') returning id into eid;
   insert into public.tests(test_id,title,test_type,exam_id,total_questions,duration_minutes,marks_per_question,negative_marking,is_premium,status)
   values(p->>'test_id',p->>'title',(p->>'test_type')::public.test_type,eid,(p->>'total_questions')::int,(p->>'duration_minutes')::int,
   (p->>'marks_per_question')::numeric,(p->>'negative_marking')::boolean,job.premium,'published') returning id into tid;
 else
   eid:=t.exam_id;tid:=t.id;
   if (rep->>'metadata_changed')::boolean then
     update public.tests set title=p->>'title',test_type=(p->>'test_type')::public.test_type,total_questions=(p->>'total_questions')::int,
     duration_minutes=(p->>'duration_minutes')::int,marks_per_question=(p->>'marks_per_question')::numeric,negative_marking=(p->>'negative_marking')::boolean where id=tid;
   end if;
   -- An archived test remains archived; restoration is a separate action.
 end if;
 for v in select value from jsonb_array_elements(p->'passages') loop
   insert into public.passages(exam_id,passage_code,passage_label,passage_text)
   values(eid,v->>'passage_id',v->>'passage_label',v->>'passage_text')
   on conflict(exam_id,passage_code) do update set passage_label=excluded.passage_label,passage_text=excluded.passage_text
   where public.passages.passage_label is distinct from excluded.passage_label or public.passages.passage_text is distinct from excluded.passage_text;
 end loop;
 for v in select value from jsonb_array_elements(p->'questions') loop
   seq:=seq+1; c:=rep->'items'->(seq-1); act:=c->>'action';
   select id into qid from public.questions where question_code=v->>'question_code';
   if act<>'unchanged' then
     select id into uid from public.units where name=v->>'unit';
     if uid is null then raise exception 'Unknown unit'; end if;
     topic:=null;subtopic:=null;pid:=null;
     if v->>'topic' is not null then
       insert into public.topics(unit_id,name) values(uid,v->>'topic') on conflict(unit_id,name) do nothing;
       select id into topic from public.topics where unit_id=uid and name=v->>'topic';
     end if;
     if v->>'subtopic' is not null then
       insert into public.subtopics(topic_id,name) values(topic,v->>'subtopic') on conflict(topic_id,name) do nothing;
       select id into subtopic from public.subtopics where topic_id=topic and name=v->>'subtopic';
     end if;
     if v->>'passage_id' is not null then select id into pid from public.passages where exam_id=eid and passage_code=v->>'passage_id'; if pid is null then raise exception 'Missing passage'; end if; end if;
     if act='new' then
       insert into public.questions(question_code,exam_id,question_number,unit_id,topic_id,subtopic_id,content_format,question_text,passage_id,difficulty,is_negative_framing,status,answer_status,explanation)
       values(v->>'question_code',eid,(v->>'question_number')::int,uid,topic,subtopic,(v->>'content_format')::public.content_format,v->>'question_text',pid,
         coalesce(v->>'difficulty','medium'),(v->>'is_negative_framing')::boolean,'published',(v->>'answer_status')::public.answer_status,v->>'explanation') returning id into qid;
     else
       key_changed:=c->'fields' ? 'correct_option_label' or c->'fields' ? 'answer_status';
       update public.questions set question_number=(v->>'question_number')::int,unit_id=uid,topic_id=topic,subtopic_id=subtopic,
         content_format=(v->>'content_format')::public.content_format,question_text=v->>'question_text',passage_id=pid,difficulty=coalesce(v->>'difficulty',difficulty),
         is_negative_framing=(v->>'is_negative_framing')::boolean,status='published',answer_status=(v->>'answer_status')::public.answer_status,
         explanation=v->>'explanation',updated_at=now(),revised_at=now(),answer_key_version=answer_key_version+case when key_changed then 1 else 0 end where id=qid;
     end if;
     -- Preserve existing child IDs when their natural keys remain.
     insert into public.question_options(question_id,option_id,option_text,sort_order)
     select qid,x->>'option_id',x->>'option_text',(x->>'option_id')::int from jsonb_array_elements(v->'options') a(x)
     on conflict(question_id,option_id) do update set option_text=excluded.option_text,sort_order=excluded.sort_order
     where public.question_options.option_text is distinct from excluded.option_text or public.question_options.sort_order is distinct from excluded.sort_order;
     delete from public.question_options z where question_id=qid and not exists(select 1 from jsonb_array_elements(v->'options') a(x) where x->>'option_id'=z.option_id);
     insert into public.question_statements(question_id,label,text,sort_order)
     select qid,x->>'label',x->>'text',(o-1)::int from jsonb_array_elements(v->'statements') with ordinality a(x,o)
     on conflict(question_id,label) do update set text=excluded.text,sort_order=excluded.sort_order
     where public.question_statements.text is distinct from excluded.text or public.question_statements.sort_order is distinct from excluded.sort_order;
     delete from public.question_statements z where question_id=qid and not exists(select 1 from jsonb_array_elements(v->'statements') a(x) where x->>'label'=z.label);
     insert into public.question_match_items(question_id,side,label,text,sort_order)
     select qid,s.side,x->>'label',x->>'text',(o-1)::int from (values('left',v->'match_left'),('right',v->'match_right')) s(side,items)
     cross join lateral jsonb_array_elements(s.items) with ordinality a(x,o)
     on conflict(question_id,side,label) do update set text=excluded.text,sort_order=excluded.sort_order
     where public.question_match_items.text is distinct from excluded.text or public.question_match_items.sort_order is distinct from excluded.sort_order;
     delete from public.question_match_items z where question_id=qid and not exists(select 1 from jsonb_array_elements(case when z.side='left' then v->'match_left' else v->'match_right' end) a(x) where x->>'label'=z.label);
     insert into public.answers(question_id,correct_option_id,scoring_type) values(qid,v->>'correct_option_label','single_correct')
     on conflict(question_id) do update set correct_option_id=excluded.correct_option_id
     where public.answers.correct_option_id is distinct from excluded.correct_option_id;
   end if;
   insert into public.test_questions(test_id,question_id,sequence_number) values(tid,qid,seq)
   on conflict(test_id,question_id) do update set sequence_number=excluded.sequence_number
   where public.test_questions.sequence_number is distinct from excluded.sequence_number;
 end loop;
 -- Unlink only; never delete stored question content or historical responses.
 delete from public.test_questions tq where tq.test_id=tid and not exists(
   select 1 from public.questions z join jsonb_array_elements(p->'questions') a(x) on z.question_code=x->>'question_code' where z.id=tq.question_id);
 if (select count(*) from public.test_questions where test_id=tid)<>(p->>'total_questions')::int
   or exists(select 1 from public.test_questions l left join public.answers a on a.question_id=l.question_id
      where l.test_id=tid and (a.question_id is null or (select count(*) from public.question_options o where o.question_id=l.question_id)<>4)) then
   raise exception 'Final integrity check failed; import rolled back.';
 end if;
 v_result:=jsonb_build_object('ok',true,'test',jsonb_build_object('id',tid,'test_id',p->>'test_id','title',p->>'title','status',coalesce(t.status,'published')),
   'counts',jsonb_build_object('questions',(p->>'total_questions')::int,'inserted',(rep->>'new')::int,'updated',(rep->>'changed')::int,
     'unchanged',(rep->>'unchanged')::int,'unlinked',jsonb_array_length(rep->'removed'),'dropped',(select count(*) from jsonb_array_elements(p->'questions') a(x) where x->>'answer_status'='dropped'),
     'options',4*(p->>'total_questions')::int,'passages',jsonb_array_length(p->'passages')),
   'warnings',coalesce(job.report->'warnings','[]'));
 update public.admin_import_jobs set status='published',completed_at=now(),backup=plan->'backup',result=v_result where id=job.id;
 return v_result;
end;
$$;
revoke all on function public.admin_import_publish(uuid,uuid) from public,anon,authenticated;
grant execute on function public.admin_import_publish(uuid,uuid) to service_role;

-- Archive/restore only regular papers. The existing eligibility check prevents
-- new attempts for archived tests; history itself is retained.
create function public.admin_import_archive(p_actor uuid,p_test uuid,p_archive boolean)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare t public.tests%rowtype; next_status text; output jsonb;
begin
 perform public.admin_import_assert_actor(p_actor);
 perform set_config('lock_timeout','2500ms',true);
 perform pg_advisory_xact_lock(87511031);
 lock table public.tests,public.test_attempts in share row exclusive mode;
 select * into t from public.tests where id=p_test and not is_user_generated;
 if t.id is null or t.status not in ('published','archived') then raise exception 'Regular test not found.' using errcode='P0001'; end if;
 next_status:=case when p_archive then 'archived' else 'published' end;
 if t.status=next_status then return jsonb_build_object('ok',true,'status',next_status); end if;
 if p_archive and exists(select 1 from public.test_attempts where test_id=t.id and status='in_progress') then raise exception 'Active attempts exist; archive is blocked.' using errcode='P0001'; end if;
 update public.tests set status=next_status where id=t.id;
 output:=jsonb_build_object('ok',true,'status',next_status,'test',jsonb_build_object('id',t.id,'test_id',t.test_id,'title',t.title));
 insert into public.admin_import_jobs(actor_id,status,mode,test_id,title,premium,completed_at,backup,result)
 values(p_actor,case when p_archive then 'archived' else 'restored' end,case when p_archive then 'archive' else 'restore' end,t.test_id,t.title,t.is_premium,now(),jsonb_build_object('test',to_jsonb(t)),output);
 return output;
end;
$$;
revoke all on function public.admin_import_archive(uuid,uuid,boolean) from public,anon,authenticated;
grant execute on function public.admin_import_archive(uuid,uuid,boolean) to service_role;

-- Closes the race between the app's existing test entitlement check and the
-- INSERT of a new attempt, without changing published-test submission/scoring.
create function public.admin_import_guard_archived_attempt() returns trigger
language plpgsql security invoker set search_path = ''
as $$
declare current_status text;
begin
 select status into current_status from public.tests where id=new.test_id for share;
 if current_status='archived' then
   raise exception 'This test is archived' using errcode='23514';
 end if;
 return new;
end;
$$;
revoke all on function public.admin_import_guard_archived_attempt() from public,anon,authenticated;
grant execute on function public.admin_import_guard_archived_attempt() to service_role;
create trigger admin_import_guard_archived_attempt before insert on public.test_attempts
for each row execute function public.admin_import_guard_archived_attempt();
