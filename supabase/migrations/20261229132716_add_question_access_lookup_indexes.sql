-- Already applied to the live Supabase project via the migration API.
-- No row data or access policies are modified.
set local lock_timeout = '1s';
create index if not exists idx_test_questions_question_id on public.test_questions(question_id);
create index if not exists idx_questions_passage_id on public.questions(passage_id) where passage_id is not null;
