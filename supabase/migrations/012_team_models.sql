-- =====================================================================
-- TBL Studio — migration 012: team models in application exercises
-- * Model problems (built in the optimization modeler) can now go in
--   application exercises too. The team builds the model together and one
--   person submits it for the team, like an open-response question.
-- * The submission is locked; on the projector you show every team's plan,
--   objective value and binding constraints side by side, then reveal your
--   model answer. Not scored (like open-response questions).
-- Run once in Supabase → SQL Editor (after 011).
-- =====================================================================

-- Model problems: homework or application exercises. Homework still holds model problems only.
create or replace function public.open_only_in_ae() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text := (select kind from assessments where id = new.assessment_id);
begin
  if new.kind = 'open' and k <> 'ae' then
    raise exception 'Open-response questions can only be used in application exercises';
  end if;
  if new.kind = 'model' and k not in ('hw', 'ae') then
    raise exception 'Model problems can only be used in homework or application exercises';
  end if;
  if k = 'hw' and new.kind <> 'model' then
    raise exception 'Homework holds model problems only';
  end if;
  return new;
end $$;

-- A team's submitted model. result = what the modeler found (status, value, plan, binding constraints).
create table if not exists public.team_models (
  question_id  uuid not null references public.questions on delete cascade,
  team_id      uuid not null references public.teams on delete cascade,
  model        jsonb not null,
  result       jsonb not null,
  submitted_by text not null,
  submitted_at timestamptz not null default now(),
  primary key (question_id, team_id)
);
alter table public.team_models enable row level security;
drop policy if exists read on public.team_models;
create policy read on public.team_models for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
revoke all on public.team_models from anon;
revoke insert, update, delete on public.team_models from authenticated;
grant select on public.team_models to authenticated;
drop trigger if exists block_archived on public.team_models;
create trigger block_archived before insert or update on public.team_models
  for each row execute function public.block_archived();

create or replace function public.submit_team_model(p_question uuid, p_model jsonb, p_result jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare c record; k text;
begin
  select * into c from _team_context(p_question);
  select kind into k from questions where id = p_question;
  if k <> 'model' then raise exception 'This question does not take a model'; end if;
  if p_model is null or jsonb_typeof(p_model) <> 'object' or coalesce(jsonb_typeof(p_model->'vars'), '') <> 'array' then
    raise exception 'The model is missing';
  end if;
  if coalesce(p_result->>'status', '') not in ('optimal', 'infeasible', 'unbounded') then
    raise exception 'Solve the model before submitting it';
  end if;
  if length(p_model::text) > 200000 then raise exception 'The model is too large'; end if;
  if exists (select 1 from team_models where question_id = p_question and team_id = c.team) then
    raise exception 'Your team already submitted a model';
  end if;
  insert into team_models(question_id, team_id, model, result, submitted_by)
  values (p_question, c.team, p_model, p_result, me());
  insert into team_progress(question_id, team_id, tried, solved) values (p_question, c.team, '{}', true)
  on conflict (question_id, team_id) do update set solved = true;
end $$;

-- Resetting a team's question also clears a submitted model.
create or replace function public.reset_team_question(p_question uuid, p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_instructor(course_of_question(p_question)) then raise exception 'Instructors only'; end if;
  delete from team_progress where question_id = p_question and team_id = p_team;
  delete from team_attempts where question_id = p_question and team_id = p_team;
  delete from team_picks    where question_id = p_question and team_id = p_team;
  delete from open_answers  where question_id = p_question and team_id = p_team;
  delete from team_models   where question_id = p_question and team_id = p_team;
end $$;

revoke all on function public.submit_team_model(uuid, jsonb, jsonb) from anon, public;
grant execute on function public.submit_team_model(uuid, jsonb, jsonb) to authenticated;

alter publication supabase_realtime add table public.team_models;
