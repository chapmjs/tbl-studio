-- =====================================================================
-- TBL Studio — migration 011: individual homework built in the optimization modeler
-- * A new activity kind, 'hw': individual work, open until you close it.
-- * A new question kind, 'model': the student builds a model in the modeler
--   (shown in a frame) and submits it. TBL Studio compares the model's result
--   with your key and answers at once: correct, or a hint about what is off.
-- * Students can resubmit. First-try correct = full credit; correct on a later
--   try = resubmit_credit (70% unless you change it).
-- Run once in Supabase → SQL Editor (after 010).
-- =====================================================================

-- ---------- activity and question kinds ------------------------------
alter table public.assessments drop constraint if exists assessments_kind_check;
alter table public.assessments add constraint assessments_kind_check check (kind in ('rat', 'ae', 'hw'));
alter table public.assessments add column if not exists resubmit_credit numeric not null default 0.7
  check (resubmit_credit between 0 and 1);

alter table public.questions drop constraint if exists questions_kind_check;
alter table public.questions add constraint questions_kind_check check (kind in ('mc', 'open', 'model'));
alter table public.questions drop constraint if exists questions_options_check;
alter table public.questions add constraint questions_options_check check (
  (kind = 'mc' and cardinality(options) between 2 and 8) or (kind in ('open', 'model') and cardinality(options) = 0));

-- Open questions stay in application exercises; model problems live only in homework.
create or replace function public.open_only_in_ae() returns trigger
language plpgsql security definer set search_path = public as $$
declare k text := (select kind from assessments where id = new.assessment_id);
begin
  if new.kind = 'open' and k <> 'ae' then
    raise exception 'Open-response questions can only be used in application exercises';
  end if;
  if new.kind = 'model' and k <> 'hw' then
    raise exception 'Model problems can only be used in homework';
  end if;
  if k = 'hw' and new.kind <> 'model' then
    raise exception 'Homework holds model problems only';
  end if;
  return new;
end $$;

-- ---------- the key: your solved model --------------------------------
-- status/value are the key's result; students see the key only after you close the homework.
create table if not exists public.model_keys (
  question_id uuid primary key references public.questions on delete cascade,
  sense       text not null check (sense in ('max', 'min')),
  status      text not null,
  value       numeric,
  model       jsonb not null
);
alter table public.model_keys enable row level security;
drop policy if exists read  on public.model_keys;
drop policy if exists write on public.model_keys;
create policy read on public.model_keys for select using (
  is_instructor(course_of_question(question_id))
  or exists (select 1 from questions q join assessments a on a.id = q.assessment_id
             where q.id = question_id and is_enrolled(a.course_id) and a.status = 'closed'));
create policy write on public.model_keys for all
  using (is_instructor(course_of_question(question_id)))
  with check (is_instructor(course_of_question(question_id)));
revoke all on public.model_keys from anon;
grant select, insert, update, delete on public.model_keys to authenticated;

-- ---------- student submissions --------------------------------------
create table if not exists public.model_submissions (
  question_id  uuid not null references public.questions on delete cascade,
  email        text not null,
  attempt      int  not null,
  model        jsonb not null,
  status       text not null,
  value        numeric,
  correct      boolean not null,
  feedback     text not null,
  submitted_at timestamptz not null default now(),
  primary key (question_id, email, attempt)
);
alter table public.model_submissions enable row level security;
drop policy if exists read on public.model_submissions;
create policy read on public.model_submissions for select
  using (email = me() or is_instructor(course_of_question(question_id)));
drop policy if exists instr_del on public.model_submissions;
create policy instr_del on public.model_submissions for delete
  using (is_instructor(course_of_question(question_id)));
revoke all on public.model_submissions from anon;
revoke insert, update on public.model_submissions from authenticated;
grant select, delete on public.model_submissions to authenticated;
drop trigger if exists block_archived on public.model_submissions;
create trigger block_archived before insert or update on public.model_submissions
  for each row execute function public.block_archived();

-- Compare a submitted result with the key and say what to look at, without giving the key away.
create or replace function public._model_feedback(k model_keys, p_status text, p_value numeric)
returns table (correct boolean, msg text)
language plpgsql immutable as $$
declare tol numeric;
begin
  if p_status = k.status and (k.status <> 'optimal'
       or abs(p_value - k.value) <= 0.0001 * greatest(1, abs(k.value))) then
    return query select true, 'Correct.'; return;
  end if;
  if p_status = 'infeasible' then
    return query select false, 'Your model has no feasible plan, but the problem does. Check the direction (≤, ≥ or =) and the right-hand side of each constraint.'; return;
  elsif p_status = 'unbounded' then
    return query select false, 'Your model''s objective can improve forever. A limit is probably missing, or a sign is reversed.'; return;
  elsif p_status <> 'optimal' then
    return query select false, 'Your model could not be solved. Check that it has an objective and at least one constraint.'; return;
  elsif k.status <> 'optimal' then
    return query select false, 'Your model finds a plan, but the problem as stated should not have one. Read the requirements again.'; return;
  end if;
  -- both optimal, different values
  if (k.sense = 'max') = (p_value > k.value) then
    return query select false, case when k.sense = 'max'
      then 'Not yet. Your best value is higher than it should be: a limit may be missing or too loose.'
      else 'Not yet. Your lowest cost is lower than it should be: a requirement may be missing or too weak.' end;
  else
    return query select false, case when k.sense = 'max'
      then 'Not yet. Your best value is lower than it should be: a constraint may be too tight, or a coefficient may be wrong.'
      else 'Not yet. Your lowest cost is higher than it should be: a requirement may be too strong, or a cost may be wrong.' end;
  end if;
end $$;

-- A student submits a model and its result (status, objective value).
create or replace function public.submit_model(p_question uuid, p_model jsonb, p_status text, p_value numeric)
returns jsonb
language plpgsql security definer set search_path = public as $$
declare a assessments; qk text; k model_keys; n int; fb record; credit numeric;
begin
  select a2.* into a from assessments a2 join questions q on q.assessment_id = a2.id where q.id = p_question;
  select kind into qk from questions where id = p_question;
  if a.id is null or qk <> 'model' then raise exception 'This problem does not take a model'; end if;
  if not is_enrolled(a.course_id) then raise exception 'You are not enrolled in this course'; end if;
  if a.status <> 'open' then raise exception 'This homework is not open'; end if;
  if p_status not in ('optimal', 'infeasible', 'unbounded') then raise exception 'Unknown result: %', p_status; end if;
  if p_model is null or jsonb_typeof(p_model) <> 'object' then raise exception 'The model is missing'; end if;
  if exists (select 1 from model_submissions where question_id = p_question and email = me() and correct) then
    raise exception 'You already have this one right. Nothing more to submit.';
  end if;
  select * into k from model_keys where question_id = p_question;
  if k.question_id is null then raise exception 'Your instructor has not set the key for this problem yet'; end if;
  select coalesce(max(attempt), 0) + 1 into n from model_submissions where question_id = p_question and email = me();
  select * into fb from _model_feedback(k, p_status, p_value);
  insert into model_submissions(question_id, email, attempt, model, status, value, correct, feedback)
  values (p_question, me(), n, p_model, p_status, case when p_status = 'optimal' then p_value end, fb.correct, fb.msg);
  credit := case when not fb.correct then 0 when n = 1 then 1 else a.resubmit_credit end;
  return jsonb_build_object('attempt', n, 'correct', fb.correct, 'feedback', fb.msg, 'credit', credit);
end $$;

-- One row per student per problem: tries, first correct try, credit (0–1).
create or replace function public.model_scores(p_assessment uuid)
returns table (email text, name text, question_id uuid, attempts int, first_correct int, credit numeric,
               last_status text, last_value numeric, last_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
declare a assessments;
begin
  select * into a from assessments where id = p_assessment;
  if a.id is null then return; end if;
  if not (is_instructor(a.course_id) or is_enrolled(a.course_id)) then raise exception 'Not allowed'; end if;
  return query
  with s as (
    select m.question_id, m.email, count(*)::int n, min(m.attempt) filter (where m.correct) fc,
           (array_agg(m.status order by m.attempt desc))[1] ls, (array_agg(m.value order by m.attempt desc))[1] lv,
           max(m.submitted_at) la
    from model_submissions m join questions q on q.id = m.question_id
    where q.assessment_id = p_assessment
      and (is_instructor(a.course_id) or m.email = me())
    group by m.question_id, m.email)
  select e.email, e.name, q.id, coalesce(s.n, 0), s.fc,
         case when s.fc is null then 0 when s.fc = 1 then 1 else a.resubmit_credit end,
         s.ls, s.lv, s.la
  from enrollments e
  cross join questions q
  left join s on s.question_id = q.id and s.email = e.email
  where e.course_id = a.course_id and q.assessment_id = p_assessment
    and (is_instructor(a.course_id) or e.email = me())
  order by e.name, q.position;
end $$;

revoke all on function public.submit_model(uuid, jsonb, text, numeric), public.model_scores(uuid),
  public._model_feedback(model_keys, text, numeric) from anon, public;
grant execute on function public.submit_model(uuid, jsonb, text, numeric), public.model_scores(uuid) to authenticated;

alter publication supabase_realtime add table public.model_submissions;
