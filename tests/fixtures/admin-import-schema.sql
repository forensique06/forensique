-- Synthetic database fixture generated from the production column and constraint definitions. No production data.
create role anon; create role authenticated; create role service_role bypassrls;
create schema auth; create table auth.users(id uuid primary key);
create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub',true),'')::uuid $$;
create type public.answer_status as enum ('valid','dropped');
create type public.attempt_status as enum ('in_progress','submitted','auto_submitted','abandoned');
create type public.content_format as enum ('plain','statement_based','arrangement','match_following');
create type public.note_status as enum ('draft','published');
create type public.question_status as enum ('draft','published','archived');
create type public.response_status as enum ('not_visited','not_answered','answered','marked_for_review','answered_and_marked');
create type public.subscription_status as enum ('active','past_due','cancelled','expired','created');
create type public.test_type as enum ('previous_year','topic_wise','custom','full_mock');
create table public.profiles (
 "id" uuid not null,
 "email" text not null,
 "full_name" text,
 "role" text default 'student'::text not null,
 "created_at" timestamp with time zone default now() not null
);
create table public.exams (
 "id" uuid default gen_random_uuid() not null,
 "exam_name" text not null,
 "subject" text default 'Forensic Science'::text not null,
 "paper" text default 'Paper-II'::text not null,
 "session" text,
 "year" integer,
 "exam_date" date,
 "agency" text default 'NTA'::text
);
create table public.units (
 "id" uuid default gen_random_uuid() not null,
 "name" text not null,
 "sort_order" integer default 0 not null
);
create table public.topics (
 "id" uuid default gen_random_uuid() not null,
 "unit_id" uuid not null,
 "name" text not null,
 "sort_order" integer default 0 not null
);
create table public.subtopics (
 "id" uuid default gen_random_uuid() not null,
 "topic_id" uuid not null,
 "name" text not null,
 "sort_order" integer default 0 not null
);
create table public.passages (
 "id" uuid default gen_random_uuid() not null,
 "exam_id" uuid,
 "passage_code" text not null,
 "passage_label" text,
 "passage_text" text not null
);
create table public.questions (
 "id" uuid default gen_random_uuid() not null,
 "question_code" text not null,
 "exam_id" uuid,
 "question_number" integer,
 "unit_id" uuid,
 "topic_id" uuid,
 "subtopic_id" uuid,
 "content_format" public.content_format default 'plain'::content_format not null,
 "question_text" text not null,
 "passage_id" uuid,
 "difficulty" text default 'medium'::text,
 "marks" numeric default 2 not null,
 "negative_marks" numeric default 0 not null,
 "is_negative_framing" boolean default false not null,
 "status" public.question_status default 'draft'::question_status not null,
 "answer_status" public.answer_status default 'valid'::answer_status not null,
 "explanation" text,
 "answer_key_version" integer default 1 not null,
 "revised_at" timestamp with time zone,
 "created_at" timestamp with time zone default now() not null,
 "updated_at" timestamp with time zone default now() not null
);
create table public.question_options (
 "id" uuid default gen_random_uuid() not null,
 "question_id" uuid not null,
 "option_id" text not null,
 "option_text" text not null,
 "sort_order" integer default 0 not null
);
create table public.question_statements (
 "id" uuid default gen_random_uuid() not null,
 "question_id" uuid not null,
 "label" text not null,
 "text" text not null,
 "sort_order" integer default 0 not null
);
create table public.question_match_items (
 "id" uuid default gen_random_uuid() not null,
 "question_id" uuid not null,
 "side" text not null,
 "label" text not null,
 "text" text not null,
 "sort_order" integer default 0 not null
);
create table public.answers (
 "question_id" uuid not null,
 "correct_option_id" text,
 "correct_option_ids" text[],
 "scoring_type" text default 'single_correct'::text not null
);
create table public.tests (
 "id" uuid default gen_random_uuid() not null,
 "test_id" text not null,
 "title" text not null,
 "test_type" public.test_type not null,
 "exam_id" uuid,
 "total_questions" integer not null,
 "duration_minutes" integer not null,
 "marks_per_question" numeric default 2 not null,
 "negative_marking" boolean default false not null,
 "is_premium" boolean default true not null,
 "is_user_generated" boolean default false not null,
 "created_by" uuid,
 "status" text default 'published'::text not null,
 "created_at" timestamp with time zone default now() not null,
 "paper_range" jsonb
);
create table public.test_questions (
 "test_id" uuid not null,
 "question_id" uuid not null,
 "sequence_number" integer not null,
 "marks_override" numeric
);
create table public.test_attempts (
 "id" uuid default gen_random_uuid() not null,
 "user_id" uuid not null,
 "test_id" uuid not null,
 "status" public.attempt_status default 'in_progress'::attempt_status not null,
 "started_at" timestamp with time zone default now() not null,
 "submitted_at" timestamp with time zone,
 "time_taken_seconds" integer,
 "score" numeric,
 "correct_count" integer,
 "incorrect_count" integer,
 "unattempted_count" integer,
 "created_at" timestamp with time zone default now() not null
);
create table public.attempt_responses (
 "attempt_id" uuid not null,
 "question_id" uuid not null,
 "selected_option_id" text,
 "status" public.response_status default 'not_visited'::response_status not null,
 "is_correct" boolean,
 "time_spent_seconds" integer default 0 not null,
 "answered_at" timestamp with time zone
);
create table public.practice_attempts (
 "id" uuid default gen_random_uuid() not null,
 "user_id" uuid not null,
 "question_id" uuid not null,
 "selected_option_id" text,
 "is_correct" boolean,
 "attempted_at" timestamp with time zone default now() not null
);
alter table public.answers add constraint answers_pkey PRIMARY KEY (question_id);
alter table public.attempt_responses add constraint attempt_responses_pkey PRIMARY KEY (attempt_id, question_id);
alter table public.exams add constraint exams_pkey PRIMARY KEY (id);
alter table public.passages add constraint passages_exam_id_passage_code_key UNIQUE (exam_id, passage_code);
alter table public.passages add constraint passages_pkey PRIMARY KEY (id);
alter table public.practice_attempts add constraint practice_attempts_pkey PRIMARY KEY (id);
alter table public.profiles add constraint profiles_email_key UNIQUE (email);
alter table public.profiles add constraint profiles_pkey PRIMARY KEY (id);
alter table public.question_match_items add constraint question_match_items_pkey PRIMARY KEY (id);
alter table public.question_match_items add constraint question_match_items_question_id_side_label_key UNIQUE (question_id, side, label);
alter table public.question_match_items add constraint question_match_items_side_check CHECK ((side = ANY (ARRAY['left'::text, 'right'::text])));
alter table public.question_options add constraint question_options_pkey PRIMARY KEY (id);
alter table public.question_options add constraint question_options_question_id_option_id_key UNIQUE (question_id, option_id);
alter table public.question_statements add constraint question_statements_pkey PRIMARY KEY (id);
alter table public.question_statements add constraint question_statements_question_id_label_key UNIQUE (question_id, label);
alter table public.questions add constraint questions_pkey PRIMARY KEY (id);
alter table public.questions add constraint questions_question_code_key UNIQUE (question_code);
alter table public.subtopics add constraint subtopics_pkey PRIMARY KEY (id);
alter table public.subtopics add constraint subtopics_topic_id_name_key UNIQUE (topic_id, name);
alter table public.test_attempts add constraint test_attempts_pkey PRIMARY KEY (id);
alter table public.test_questions add constraint test_questions_pkey PRIMARY KEY (test_id, question_id);
alter table public.tests add constraint tests_paper_range_valid CHECK (((paper_range IS NULL) OR ((is_user_generated IS TRUE) AND (test_type = 'custom'::test_type) AND (jsonb_typeof(paper_range) = 'object'::text) AND (
CASE (paper_range ->> 'mode'::text)
    WHEN 'all'::text THEN (paper_range = '{"mode": "all"}'::jsonb)
    WHEN 'year'::text THEN ((jsonb_typeof((paper_range -> 'from'::text)) = 'number'::text) AND (jsonb_typeof((paper_range -> 'to'::text)) = 'number'::text) AND ((paper_range ->> 'from'::text) ~ '^[1-9][0-9]{3}$'::text) AND ((paper_range ->> 'to'::text) ~ '^[1-9][0-9]{3}$'::text) AND ((paper_range ->> 'from'::text) <= (paper_range ->> 'to'::text)))
    WHEN 'session'::text THEN ((jsonb_typeof((paper_range -> 'from'::text)) = 'string'::text) AND (jsonb_typeof((paper_range -> 'to'::text)) = 'string'::text) AND ((paper_range ->> 'from'::text) ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'::text) AND ((paper_range ->> 'to'::text) ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$'::text) AND ((paper_range ->> 'from'::text) <= (paper_range ->> 'to'::text)))
    ELSE false
END IS TRUE))));
alter table public.tests add constraint tests_pkey PRIMARY KEY (id);
alter table public.tests add constraint tests_test_id_key UNIQUE (test_id);
alter table public.topics add constraint topics_pkey PRIMARY KEY (id);
alter table public.topics add constraint topics_unit_id_name_key UNIQUE (unit_id, name);
alter table public.units add constraint units_name_key UNIQUE (name);
alter table public.units add constraint units_pkey PRIMARY KEY (id);
alter table public.answers add constraint answers_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE;
alter table public.attempt_responses add constraint attempt_responses_attempt_id_fkey FOREIGN KEY (attempt_id) REFERENCES test_attempts(id) ON DELETE CASCADE;
alter table public.attempt_responses add constraint attempt_responses_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id);
alter table public.passages add constraint passages_exam_id_fkey FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE CASCADE;
alter table public.practice_attempts add constraint practice_attempts_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id);
alter table public.practice_attempts add constraint practice_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.profiles add constraint profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;
alter table public.question_match_items add constraint question_match_items_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE;
alter table public.question_options add constraint question_options_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE;
alter table public.question_statements add constraint question_statements_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE;
alter table public.questions add constraint questions_exam_id_fkey FOREIGN KEY (exam_id) REFERENCES exams(id) ON DELETE SET NULL;
alter table public.questions add constraint questions_passage_id_fkey FOREIGN KEY (passage_id) REFERENCES passages(id);
alter table public.questions add constraint questions_subtopic_id_fkey FOREIGN KEY (subtopic_id) REFERENCES subtopics(id);
alter table public.questions add constraint questions_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES topics(id);
alter table public.questions add constraint questions_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id);
alter table public.subtopics add constraint subtopics_topic_id_fkey FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE;
alter table public.test_attempts add constraint test_attempts_test_id_fkey FOREIGN KEY (test_id) REFERENCES tests(id) ON DELETE CASCADE;
alter table public.test_attempts add constraint test_attempts_user_id_fkey FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;
alter table public.test_questions add constraint test_questions_question_id_fkey FOREIGN KEY (question_id) REFERENCES questions(id);
alter table public.test_questions add constraint test_questions_test_id_fkey FOREIGN KEY (test_id) REFERENCES tests(id) ON DELETE CASCADE;
alter table public.tests add constraint tests_created_by_fkey FOREIGN KEY (created_by) REFERENCES profiles(id);
alter table public.tests add constraint tests_exam_id_fkey FOREIGN KEY (exam_id) REFERENCES exams(id);
alter table public.topics add constraint topics_unit_id_fkey FOREIGN KEY (unit_id) REFERENCES units(id) ON DELETE CASCADE;
grant usage on schema public,auth to service_role,authenticated,anon; grant all on all tables in schema public to service_role;
insert into auth.users(id) values('10000000-0000-0000-0000-000000000001'),('10000000-0000-0000-0000-000000000002');
insert into profiles(id,email,role) values('10000000-0000-0000-0000-000000000001','admin@example.invalid','admin'),('10000000-0000-0000-0000-000000000002','student@example.invalid','student');
insert into units(name,sort_order) select 'Unit '||i,i from generate_series(1,10) i;
CREATE OR REPLACE FUNCTION public.finalize_attempt(p_attempt_id uuid, p_auto boolean DEFAULT false)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_attempt record;
  v_marks numeric;
  v_neg numeric;
  v_correct int := 0;
  v_incorrect int := 0;
  v_unattempted int := 0;
  v_score numeric;
  v_time_taken int;
begin
  if v_uid is null then
    return jsonb_build_object(
      'ok', false,
      'error', 'not_authenticated'
    );
  end if;

  select
    ta.*,
    t.marks_per_question,
    t.negative_marking
  into v_attempt
  from test_attempts ta
  join tests t on t.id = ta.test_id
  where ta.id = p_attempt_id;

  if v_attempt.id is null then
    return jsonb_build_object(
      'ok', false,
      'error', 'attempt_not_found'
    );
  end if;

  if v_attempt.user_id <> v_uid then
    return jsonb_build_object(
      'ok', false,
      'error', 'not_your_attempt'
    );
  end if;

  if v_attempt.status <> 'in_progress' then
    return jsonb_build_object(
      'ok', false,
      'error', 'already_submitted'
    );
  end if;

  v_marks := coalesce(v_attempt.marks_per_question, 2);

  v_neg := case
    when v_attempt.negative_marking then v_marks / 2
    else 0
  end;

  update attempt_responses ar
  set is_correct = case
    when q.answer_status = 'dropped' then true
    when ar.selected_option_id is null then null
    when a.correct_option_id = ar.selected_option_id then true
    else false
  end
  from questions q
  left join answers a on a.question_id = q.id
  where ar.attempt_id = p_attempt_id
    and q.id = ar.question_id;

  select
    count(*) filter (where is_correct is true),
    count(*) filter (where is_correct is false),
    count(*) filter (where is_correct is null)
  into
    v_correct,
    v_incorrect,
    v_unattempted
  from attempt_responses
  where attempt_id = p_attempt_id;

  v_score := v_correct * v_marks - v_incorrect * v_neg;

  v_time_taken := greatest(
    0,
    extract(epoch from (now() - v_attempt.started_at))::int
  );

  update test_attempts
  set
    status = case
      when p_auto then 'auto_submitted'::attempt_status
      else 'submitted'::attempt_status
    end,
    submitted_at = now(),
    time_taken_seconds = v_time_taken,
    score = v_score,
    correct_count = v_correct,
    incorrect_count = v_incorrect,
    unattempted_count = v_unattempted
  where id = p_attempt_id;

  return jsonb_build_object(
    'ok', true,
    'score', v_score,
    'correct', v_correct,
    'incorrect', v_incorrect,
    'unattempted', v_unattempted,
    'time_taken_seconds', v_time_taken
  );
end;
$function$
;
