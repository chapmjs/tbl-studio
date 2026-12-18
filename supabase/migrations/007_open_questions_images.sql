-- =====================================================================
-- TBL Studio — migration 007: open-response questions and question images
-- * Application exercises can have questions with no lettered options.
--   Teams write an answer together and submit it; it isn't auto-scored.
--   An optional model answer is shown on the projector when you reveal.
-- * Any question can carry one picture (stored in Supabase Storage).
-- Run once in Supabase → SQL Editor.
-- =====================================================================

alter table public.questions
  add column if not exists kind         text not null default 'mc',
  add column if not exists image_url    text,
  add column if not exists model_answer text;

-- Replace the option-count rule: MC needs 2–8 options, open questions have none.
do $$
declare c text;
begin
  for c in select conname from pg_constraint
           where conrelid = 'public.questions'::regclass and contype = 'c'
             and pg_get_constraintdef(oid) ilike '%cardinality(options)%' loop
    execute format('alter table public.questions drop constraint %I', c);
  end loop;
end $$;
alter table public.questions drop constraint if exists questions_kind_check;
alter table public.questions add constraint questions_kind_check check (kind in ('mc', 'open'));
alter table public.questions drop constraint if exists questions_options_check;
alter table public.questions add constraint questions_options_check check (
  (kind = 'mc' and cardinality(options) between 2 and 8) or (kind = 'open' and cardinality(options) = 0));

-- Open questions belong in application exercises only (the iRAT needs options).
create or replace function public.open_only_in_ae() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.kind = 'open' and (select kind from assessments where id = new.assessment_id) <> 'ae' then
    raise exception 'Open-response questions can only be used in application exercises';
  end if;
  return new;
end $$;
drop trigger if exists open_only_in_ae on public.questions;
create trigger open_only_in_ae before insert or update on public.questions
  for each row execute function public.open_only_in_ae();

-- A team's submitted answer to an open question.
create table if not exists public.open_answers (
  question_id  uuid not null references public.questions on delete cascade,
  team_id      uuid not null references public.teams on delete cascade,
  body         text not null,
  submitted_by text not null,
  submitted_at timestamptz not null default now(),
  primary key (question_id, team_id)
);
alter table public.open_answers enable row level security;
drop policy if exists read on public.open_answers;
create policy read on public.open_answers for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
revoke all on public.open_answers from anon;
revoke insert, update, delete on public.open_answers from authenticated;
grant select on public.open_answers to authenticated;
drop trigger if exists block_archived on public.open_answers;
create trigger block_archived before insert or update on public.open_answers
  for each row execute function public.block_archived();

create or replace function public.submit_open_answer(p_question uuid, p_body text) returns void
language plpgsql security definer set search_path = public as $$
declare c record; k text;
begin
  select * into c from _team_context(p_question);
  select kind into k from questions where id = p_question;
  if k <> 'open' then raise exception 'This question has answer options'; end if;
  if length(trim(coalesce(p_body, ''))) = 0 then raise exception 'Write your team''s answer first'; end if;
  if exists (select 1 from open_answers where question_id = p_question and team_id = c.team) then
    raise exception 'Your team already submitted an answer';
  end if;
  insert into open_answers(question_id, team_id, body, submitted_by)
  values (p_question, c.team, left(trim(p_body), 10000), me());
  insert into team_progress(question_id, team_id, tried, solved) values (p_question, c.team, '{}', true)
  on conflict (question_id, team_id) do update set solved = true;
end $$;

-- Resetting a team's question also clears a submitted open answer.
create or replace function public.reset_team_question(p_question uuid, p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_instructor(course_of_question(p_question)) then raise exception 'Instructors only'; end if;
  delete from team_progress where question_id = p_question and team_id = p_team;
  delete from team_attempts where question_id = p_question and team_id = p_team;
  delete from team_picks    where question_id = p_question and team_id = p_team;
  delete from open_answers  where question_id = p_question and team_id = p_team;
end $$;

revoke all on function public.submit_open_answer(uuid, text), public.open_only_in_ae() from anon, public;
grant execute on function public.submit_open_answer(uuid, text) to authenticated;

alter publication supabase_realtime add table public.open_answers;

-- ---------- picture storage -------------------------------------------
-- A public bucket: pictures are reachable by their (unguessable) link, so students
-- and the projector can load them without signing each request. Only instructors upload.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('question-images', 'question-images', true, 5242880,
        array['image/jpeg', 'image/png', 'image/gif', 'image/webp'])
on conflict (id) do nothing;

drop policy if exists "TBL instructors upload question images" on storage.objects;
create policy "TBL instructors upload question images" on storage.objects for insert to authenticated
  with check (bucket_id = 'question-images'
              and exists (select 1 from public.course_instructors where email = public.me()));
drop policy if exists "TBL instructors delete question images" on storage.objects;
create policy "TBL instructors delete question images" on storage.objects for delete to authenticated
  using (bucket_id = 'question-images'
         and exists (select 1 from public.course_instructors where email = public.me()));
