-- =====================================================================
-- TBL Studio — migration 009: keep model answers hidden until revealed
-- Model answers for open-response questions move to their own table that
-- students can read only after you click "Reveal answer" (or close the
-- activity) — the same protection as multiple-choice answer keys.
-- Run once in Supabase → SQL Editor (after 007).
-- =====================================================================

create table if not exists public.model_answers (
  question_id uuid primary key references public.questions on delete cascade,
  body        text not null
);

-- Move any model answers saved so far, then remove the column students could read.
do $$ begin
  if exists (select 1 from information_schema.columns
             where table_schema = 'public' and table_name = 'questions' and column_name = 'model_answer') then
    insert into public.model_answers(question_id, body)
      select id, model_answer from public.questions where coalesce(trim(model_answer), '') <> ''
      on conflict (question_id) do update set body = excluded.body;
    alter table public.questions drop column model_answer;
  end if;
end $$;

alter table public.model_answers enable row level security;
drop policy if exists read  on public.model_answers;
drop policy if exists write on public.model_answers;
create policy read on public.model_answers for select using (
  is_instructor(course_of_question(question_id))
  or exists (select 1 from questions q join assessments a on a.id = q.assessment_id
             where q.id = question_id and is_enrolled(a.course_id)
               and (q.reveal = 'answer' or a.status = 'closed')));
create policy write on public.model_answers for all
  using (is_instructor(course_of_question(question_id)))
  with check (is_instructor(course_of_question(question_id)));
revoke all on public.model_answers from anon;
grant select, insert, update, delete on public.model_answers to authenticated;
