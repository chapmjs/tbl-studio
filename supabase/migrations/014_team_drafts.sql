-- =====================================================================
-- TBL Studio — migration 014: follow the driver (team models in App Ex)
-- While a team builds a model, one teammate is the driver. The driver's
-- modeler saves a live draft; teammates' modelers follow it read-only and
-- update as the driver types. Anyone can click "Take over" to drive.
-- Run once in Supabase → SQL Editor (after 013).
-- =====================================================================

create table if not exists public.team_drafts (
  question_id uuid not null references public.questions on delete cascade,
  team_id     uuid not null references public.teams on delete cascade,
  driver      text not null,
  model       jsonb,
  alg         text,
  mode        text,
  updated_at  timestamptz not null default now(),
  primary key (question_id, team_id)
);
alter table public.team_drafts enable row level security;
drop policy if exists read on public.team_drafts;
create policy read on public.team_drafts for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
revoke all on public.team_drafts from anon;
revoke insert, update, delete on public.team_drafts from authenticated;
grant select on public.team_drafts to authenticated;
drop trigger if exists block_archived on public.team_drafts;
create trigger block_archived before insert or update on public.team_drafts
  for each row execute function public.block_archived();

-- The driver saves the team's draft. If nobody is driving yet, the first person to edit becomes the driver.
create or replace function public.save_team_draft(p_question uuid, p_model jsonb, p_alg text, p_mode text) returns void
language plpgsql security definer set search_path = public as $$
declare c record; d team_drafts;
begin
  select * into c from _team_context(p_question);
  if (select kind from questions where id = p_question) <> 'model' then raise exception 'This question does not take a model'; end if;
  if exists (select 1 from team_models where question_id = p_question and team_id = c.team) then
    raise exception 'Your team already submitted a model';
  end if;
  if length(coalesce(p_model::text, '')) + length(coalesce(p_alg, '')) > 200000 then raise exception 'The model is too large'; end if;
  select * into d from team_drafts where question_id = p_question and team_id = c.team;
  if d.driver is not null and d.driver <> me() then
    raise exception '% is driving. Click Take over to drive.',
      coalesce((select name from enrollments e join assessments a on a.course_id = e.course_id
                join questions q on q.assessment_id = a.id where q.id = p_question and e.email = d.driver), d.driver);
  end if;
  insert into team_drafts(question_id, team_id, driver, model, alg, mode, updated_at)
  values (p_question, c.team, me(), p_model, left(p_alg, 100000), p_mode, now())
  on conflict (question_id, team_id) do update
    set model = excluded.model, alg = excluded.alg, mode = excluded.mode, updated_at = now();
end $$;

-- Become the driver (keeps the current draft).
create or replace function public.take_team_drive(p_question uuid) returns void
language plpgsql security definer set search_path = public as $$
declare c record;
begin
  select * into c from _team_context(p_question);
  if (select kind from questions where id = p_question) <> 'model' then raise exception 'This question does not take a model'; end if;
  insert into team_drafts(question_id, team_id, driver) values (p_question, c.team, me())
  on conflict (question_id, team_id) do update set driver = me(), updated_at = now();
end $$;

-- Resetting a team's question also clears its draft.
create or replace function public.reset_team_question(p_question uuid, p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_instructor(course_of_question(p_question)) then raise exception 'Instructors only'; end if;
  delete from team_progress where question_id = p_question and team_id = p_team;
  delete from team_attempts where question_id = p_question and team_id = p_team;
  delete from team_picks    where question_id = p_question and team_id = p_team;
  delete from open_answers  where question_id = p_question and team_id = p_team;
  delete from team_models   where question_id = p_question and team_id = p_team;
  delete from team_drafts   where question_id = p_question and team_id = p_team;
end $$;

revoke all on function public.save_team_draft(uuid, jsonb, text, text), public.take_team_drive(uuid) from anon, public;
grant execute on function public.save_team_draft(uuid, jsonb, text, text), public.take_team_drive(uuid) to authenticated;

alter publication supabase_realtime add table public.team_drafts;
