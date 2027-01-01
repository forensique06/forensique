-- Existing rows remain NULL; new custom tests store their original selection.
set local lock_timeout = '5s';
alter table public.tests add column paper_range jsonb;

alter table public.tests add constraint tests_paper_range_valid check (
  paper_range is null or (
    is_user_generated is true and test_type = 'custom' and
    jsonb_typeof(paper_range) = 'object' and
    (case paper_range ->> 'mode'
      when 'all' then paper_range = '{"mode":"all"}'::jsonb
      when 'year' then
        jsonb_typeof(paper_range -> 'from') = 'number' and
        jsonb_typeof(paper_range -> 'to') = 'number' and
        (paper_range ->> 'from') ~ '^[1-9][0-9]{3}$' and
        (paper_range ->> 'to') ~ '^[1-9][0-9]{3}$' and
        (paper_range ->> 'from') <= (paper_range ->> 'to')
      when 'session' then
        jsonb_typeof(paper_range -> 'from') = 'string' and
        jsonb_typeof(paper_range -> 'to') = 'string' and
        (paper_range ->> 'from') ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' and
        (paper_range ->> 'to') ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' and
        (paper_range ->> 'from') <= (paper_range ->> 'to')
      else false
    end) is true
  )
);

comment on column public.tests.paper_range is 'Original custom-test paper selection; NULL for tests created before paper-range support. Uses declared exam sessions, not exam-day dates.';
