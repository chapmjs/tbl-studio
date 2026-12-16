-- =====================================================================
-- TBL Studio — database schema for Supabase (Postgres 15+)
-- Paste this whole file into Supabase → SQL Editor → Run.
-- Safe to re-run only on an empty project (it creates objects).
--
-- Conventions
--   * People are identified by lower-case email (from the sign-in token),
--     so the roster you import can be matched before students ever log in.
--   * Answer choices are 0-based integers (0 = A, 1 = B, ...).
--   * Students never read answer keys directly while a question is live;
--     all scoring happens inside SECURITY DEFINER functions below.
-- =====================================================================

-- ---------- identity helpers ----------------------------------------
create or replace function public.me() returns text
language sql stable as $$
  select lower(coalesce(auth.jwt() ->> 'email', ''))
$$;

-- People allowed to create courses. Add yourself after running this file:
--   insert into app_instructors(email) values ('you@byui.edu');
create table public.app_instructors (
  email text primary key check (email = lower(email))
);

-- Everyone who has signed in (helps you spot roster emails that don't match).
create table public.logins (
  email      text primary key,
  name       text,
  last_seen  timestamptz not null default now()
);

-- ---------- courses, teams, roster ----------------------------------
create table public.courses (
  id         uuid primary key default gen_random_uuid(),
  name       text not null,
  term       text,
  created_at timestamptz not null default now()
);

create table public.course_instructors (
  course_id uuid not null references public.courses on delete cascade,
  email     text not null check (email = lower(email)),
  primary key (course_id, email)
);

create table public.teams (
  id        uuid primary key default gen_random_uuid(),
  course_id uuid not null references public.courses on delete cascade,
  name      text not null,
  unique (course_id, name)
);

create table public.enrollments (
  course_id uuid not null references public.courses on delete cascade,
  email     text not null check (email = lower(email)),
  name      text not null,
  team_id   uuid references public.teams on delete set null,
  primary key (course_id, email)
);
create index on public.enrollments (team_id);

-- ---------- assessments & questions ---------------------------------
-- kind:   'rat' = iRAT then tRAT;  'ae' = application exercise (team only)
-- status: rat → draft | irat | trat | closed ;  ae → draft | open | closed
-- feedback (team phase): 'immediate'    = scratch-off, retry until correct
--                        'simultaneous' = one locked answer, revealed by you
create table public.assessments (
  id              uuid primary key default gen_random_uuid(),
  course_id       uuid not null references public.courses on delete cascade,
  title           text not null,
  kind            text not null check (kind in ('rat','ae')),
  status          text not null default 'draft'
                  check (status in ('draft','irat','trat','open','closed')),
  feedback        text not null default 'immediate'
                  check (feedback in ('immediate','simultaneous')),
  scores_released boolean not null default false,
  position        int not null default 0,
  created_at      timestamptz not null default now()
);

create table public.questions (
  id            uuid primary key default gen_random_uuid(),
  assessment_id uuid not null references public.assessments on delete cascade,
  position      int not null,
  stem          text not null,
  options       text[] not null check (cardinality(options) between 2 and 8),
  -- projector state for debriefs: hidden → scores → answer
  reveal        text not null default 'hidden' check (reveal in ('hidden','scores','answer')),
  unique (assessment_id, position)
);

create table public.answer_keys (
  question_id uuid primary key references public.questions on delete cascade,
  correct     int not null check (correct >= 0)
);

-- ---------- iRAT -----------------------------------------------------
create table public.irat_responses (
  question_id   uuid not null references public.questions on delete cascade,
  assessment_id uuid not null references public.assessments on delete cascade,
  email         text not null,
  allocation    int[] not null,
  primary key (question_id, email)
);
create table public.irat_submissions (
  assessment_id uuid not null references public.assessments on delete cascade,
  email         text not null,
  submitted_at  timestamptz not null default now(),
  primary key (assessment_id, email)
);

-- ---------- team phase (tRAT and application exercises) -------------
-- Each member's current pick. "round" = how many tries the team had made
-- when the pick was made, so stale picks are ignored without deleting rows.
create table public.team_picks (
  question_id uuid not null references public.questions on delete cascade,
  team_id     uuid not null references public.teams on delete cascade,
  email       text not null,
  choice      int  not null,
  round       int  not null,
  picked_at   timestamptz not null default now(),
  primary key (question_id, email)
);
create index on public.team_picks (team_id);

create table public.team_progress (
  question_id uuid not null references public.questions on delete cascade,
  team_id     uuid not null references public.teams on delete cascade,
  tried       int[] not null default '{}',   -- choices confirmed, in order
  solved      boolean not null default false, -- immediate: got it right; simultaneous: locked in
  primary key (question_id, team_id)
);
create index on public.team_progress (team_id);

create table public.team_attempts (
  id           bigserial primary key,
  question_id  uuid not null references public.questions on delete cascade,
  team_id      uuid not null references public.teams on delete cascade,
  choice       int not null,
  correct      boolean,                     -- null while hidden (simultaneous)
  confirmed_by text not null,
  created_at   timestamptz not null default now()
);
create index on public.team_attempts (team_id);

create table public.burns (
  question_id uuid not null references public.questions on delete cascade,
  team_id     uuid not null references public.teams on delete cascade,
  email       text not null,
  primary key (question_id, email)
);
create index on public.burns (team_id);

create table public.appeals (
  question_id     uuid not null references public.questions on delete cascade,
  team_id         uuid not null references public.teams on delete cascade,
  body            text not null default '',
  status          text not null default 'draft'
                  check (status in ('draft','submitted','approved','denied')),
  instructor_note text,
  updated_by      text,
  updated_at      timestamptz not null default now(),
  primary key (question_id, team_id)
);
create index on public.appeals (team_id);

-- Shared team notepad (Yjs document, base64) — one per team per question.
create table public.notes (
  question_id uuid not null references public.questions on delete cascade,
  team_id     uuid not null references public.teams on delete cascade,
  doc         text not null default '',
  plain       text not null default '',
  updated_at  timestamptz not null default now(),
  primary key (question_id, team_id)
);

-- ---------- lookup helpers (definer = bypass RLS, no recursion) -----
create or replace function public.is_instructor(p_course uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from course_instructors where course_id = p_course and email = me())
$$;

create or replace function public.is_enrolled(p_course uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from enrollments where course_id = p_course and email = me())
$$;

create or replace function public.my_team(p_course uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select team_id from enrollments where course_id = p_course and email = me()
$$;

create or replace function public.is_my_team(p_team uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from enrollments where team_id = p_team and email = me())
$$;

create or replace function public.course_of_assessment(p uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select course_id from assessments where id = p
$$;

create or replace function public.course_of_question(p uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select a.course_id from questions q join assessments a on a.id = q.assessment_id where q.id = p
$$;

create or replace function public.course_of_team(p uuid) returns uuid
language sql stable security definer set search_path = public as $$
  select course_id from teams where id = p
$$;

-- ---------- row level security --------------------------------------
alter table public.app_instructors    enable row level security;
alter table public.logins             enable row level security;
alter table public.courses            enable row level security;
alter table public.course_instructors enable row level security;
alter table public.teams              enable row level security;
alter table public.enrollments        enable row level security;
alter table public.assessments        enable row level security;
alter table public.questions          enable row level security;
alter table public.answer_keys        enable row level security;
alter table public.irat_responses     enable row level security;
alter table public.irat_submissions   enable row level security;
alter table public.team_picks         enable row level security;
alter table public.team_progress      enable row level security;
alter table public.team_attempts      enable row level security;
alter table public.burns              enable row level security;
alter table public.appeals            enable row level security;
alter table public.notes              enable row level security;

create policy self_read on public.app_instructors for select using (email = me());
create policy instr_read on public.logins for select
  using (exists (select 1 from app_instructors where email = me()));

create policy read on public.courses for select using (is_instructor(id) or is_enrolled(id));
create policy upd  on public.courses for update using (is_instructor(id));
create policy del  on public.courses for delete using (is_instructor(id));

create policy read  on public.course_instructors for select using (is_instructor(course_id));
create policy write on public.course_instructors for all
  using (is_instructor(course_id)) with check (is_instructor(course_id));

create policy read  on public.teams for select using (is_instructor(course_id) or is_enrolled(course_id));
create policy write on public.teams for all
  using (is_instructor(course_id)) with check (is_instructor(course_id));

create policy read on public.enrollments for select
  using (is_instructor(course_id) or email = me() or (team_id is not null and is_my_team(team_id)));
create policy write on public.enrollments for all
  using (is_instructor(course_id)) with check (is_instructor(course_id));

create policy read on public.assessments for select
  using (is_instructor(course_id) or (is_enrolled(course_id) and status <> 'draft'));
create policy write on public.assessments for all
  using (is_instructor(course_id)) with check (is_instructor(course_id));

create policy read on public.questions for select using (
  is_instructor(course_of_assessment(assessment_id))
  or exists (select 1 from assessments a where a.id = assessment_id
             and a.status <> 'draft' and is_enrolled(a.course_id)));
create policy write on public.questions for all
  using (is_instructor(course_of_assessment(assessment_id)))
  with check (is_instructor(course_of_assessment(assessment_id)));

-- Students see a key only after you reveal that question or close the assessment.
create policy read on public.answer_keys for select using (
  is_instructor(course_of_question(question_id))
  or exists (select 1 from questions q join assessments a on a.id = q.assessment_id
             where q.id = question_id and is_enrolled(a.course_id)
               and (q.reveal = 'answer' or a.status = 'closed')));
create policy write on public.answer_keys for all
  using (is_instructor(course_of_question(question_id)))
  with check (is_instructor(course_of_question(question_id)));

create policy read on public.irat_responses for select
  using (email = me() or is_instructor(course_of_assessment(assessment_id)));
create policy read on public.irat_submissions for select
  using (email = me() or is_instructor(course_of_assessment(assessment_id)));
create policy instr_del on public.irat_submissions for delete
  using (is_instructor(course_of_assessment(assessment_id)));
create policy instr_del on public.irat_responses for delete
  using (is_instructor(course_of_assessment(assessment_id)));

create policy read on public.team_picks for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
create policy read on public.team_progress for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
create policy instr_del on public.team_progress for delete using (is_instructor(course_of_team(team_id)));
create policy read on public.team_attempts for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
create policy instr_del on public.team_attempts for delete using (is_instructor(course_of_team(team_id)));
create policy read on public.burns for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
create policy read on public.appeals for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));

create policy read on public.notes for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
create policy ins on public.notes for insert with check (is_my_team(team_id));
create policy upd on public.notes for update using (is_my_team(team_id)) with check (is_my_team(team_id));

-- ---------- RPCs: sign-in & setup -----------------------------------
create or replace function public.hello(p_name text) returns jsonb
language plpgsql security definer set search_path = public as $$
begin
  if me() = '' then raise exception 'not signed in'; end if;
  insert into logins(email, name) values (me(), p_name)
  on conflict (email) do update set name = coalesce(excluded.name, logins.name), last_seen = now();
  return jsonb_build_object(
    'email', me(),
    'can_create_courses', exists (select 1 from app_instructors where email = me()));
end $$;

create or replace function public.create_course(p_name text, p_term text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v uuid;
begin
  if not exists (select 1 from app_instructors where email = me()) then
    raise exception 'Only instructors can create courses';
  end if;
  insert into courses(name, term) values (p_name, p_term) returning id into v;
  insert into course_instructors(course_id, email) values (v, me());
  return v;
end $$;

-- ---------- RPC: iRAT -----------------------------------------------
-- p_answers = {"<question uuid>": [points for A, B, C, ...], ...}
create or replace function public.submit_irat(p_assessment uuid, p_answers jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare a assessments; q record; alloc int[]; n int; i int; s int;
begin
  select * into a from assessments where id = p_assessment;
  if a.id is null or not is_enrolled(a.course_id) then raise exception 'Not enrolled'; end if;
  if a.kind <> 'rat' or a.status <> 'irat' then raise exception 'The iRAT is not open'; end if;
  if exists (select 1 from irat_submissions where assessment_id = a.id and email = me()) then
    raise exception 'You already submitted this iRAT';
  end if;
  for q in select id, options, position from questions where assessment_id = a.id order by position loop
    n := cardinality(q.options);
    if not (p_answers ? q.id::text) then raise exception 'Question % has no answer', q.position; end if;
    select array_agg(value::int order by ord) into alloc
      from jsonb_array_elements_text(p_answers -> q.id::text) with ordinality as t(value, ord);
    if cardinality(alloc) <> n then raise exception 'Question % needs % values', q.position, n; end if;
    s := 0;
    for i in 1..n loop
      if alloc[i] < 0 then raise exception 'Question %: points cannot be negative', q.position; end if;
      s := s + alloc[i];
    end loop;
    if s <> n then raise exception 'Question % must total % points (has %)', q.position, n, s; end if;
    insert into irat_responses(question_id, assessment_id, email, allocation)
    values (q.id, a.id, me(), alloc);
  end loop;
  insert into irat_submissions(assessment_id, email) values (a.id, me());
end $$;

-- ---------- RPC: team phase -----------------------------------------
-- Internal: validates that the caller can act on this question now and
-- returns (assessment, team, option count).
create or replace function public._team_context(p_question uuid,
  out feedback text, out team uuid, out n int)
language plpgsql security definer set search_path = public as $$
declare a assessments;
begin
  select x.* into a from assessments x join questions q on q.assessment_id = x.id where q.id = p_question;
  if a.id is null then raise exception 'Unknown question'; end if;
  feedback := a.feedback;
  team := my_team(a.course_id);
  if team is null then raise exception 'You are not on a team in this course'; end if;
  if not ((a.kind = 'rat' and a.status = 'trat') or (a.kind = 'ae' and a.status = 'open')) then
    raise exception 'This activity is not open for team answers';
  end if;
  select cardinality(options) into n from questions where id = p_question;
end $$;

create or replace function public.set_pick(p_question uuid, p_choice int) returns void
language plpgsql security definer set search_path = public as $$
declare c record; p team_progress;
begin
  select * into c from _team_context(p_question);
  if p_choice < 0 or p_choice >= c.n then raise exception 'Invalid choice'; end if;
  select * into p from team_progress where question_id = p_question and team_id = c.team;
  if coalesce(p.solved, false) then raise exception 'Your team has finished this question'; end if;
  if p_choice = any(coalesce(p.tried, '{}')) then raise exception 'Your team already tried that option'; end if;
  insert into team_picks(question_id, team_id, email, choice, round)
  values (p_question, c.team, me(), p_choice, cardinality(coalesce(p.tried, '{}')))
  on conflict (question_id, email) do update
    set choice = excluded.choice, round = excluded.round, team_id = excluded.team_id, picked_at = now();
end $$;

-- Confirms the team's answer. Returns {correct, solved, tries, points_left}.
-- In simultaneous mode "correct" is null (hidden until you reveal).
create or replace function public.confirm_team_choice(p_question uuid, p_choice int) returns jsonb
language plpgsql security definer set search_path = public as $$
declare c record; p team_progress; k int; ok boolean;
begin
  select * into c from _team_context(p_question);
  if p_choice < 0 or p_choice >= c.n then raise exception 'Invalid choice'; end if;
  insert into team_progress(question_id, team_id) values (p_question, c.team) on conflict do nothing;
  select * into p from team_progress where question_id = p_question and team_id = c.team for update;
  if p.solved then raise exception 'Your team has already finished this question'; end if;
  if p_choice = any(p.tried) then raise exception 'Your team already tried that option'; end if;
  select correct into k from answer_keys where question_id = p_question;
  if k is null then raise exception 'This question has no answer key yet'; end if;
  ok := (p_choice = k);
  if c.feedback = 'simultaneous' then
    update team_progress set tried = tried || p_choice, solved = true
      where question_id = p_question and team_id = c.team;
    insert into team_attempts(question_id, team_id, choice, correct, confirmed_by)
      values (p_question, c.team, p_choice, null, me());
    return jsonb_build_object('correct', null, 'solved', true, 'tries', 1);
  end if;
  update team_progress set tried = tried || p_choice, solved = ok
    where question_id = p_question and team_id = c.team;
  insert into team_attempts(question_id, team_id, choice, correct, confirmed_by)
    values (p_question, c.team, p_choice, ok, me());
  return jsonb_build_object('correct', ok, 'solved', ok, 'tries', cardinality(p.tried) + 1,
    'points_left', greatest(c.n - cardinality(p.tried) - 1, 0));
end $$;

-- Burning question flag: only on tRAT questions the team has missed at least once.
create or replace function public.set_burn(p_question uuid, p_on boolean) returns void
language plpgsql security definer set search_path = public as $$
declare a assessments; team uuid;
begin
  select x.* into a from assessments x join questions q on q.assessment_id = x.id where q.id = p_question;
  team := my_team(a.course_id);
  if team is null or a.kind <> 'rat' or a.status <> 'trat' then raise exception 'Appeals are not open'; end if;
  if p_on then
    if not exists (select 1 from team_attempts where question_id = p_question and team_id = team and correct = false) then
      raise exception 'Only questions your team missed can be appealed';
    end if;
    insert into burns(question_id, team_id, email) values (p_question, team, me()) on conflict do nothing;
  else
    delete from burns where question_id = p_question and email = me();
  end if;
end $$;

-- Save (p_submit=false) or submit (true) the team's appeal for a burned question.
create or replace function public.save_appeal(p_question uuid, p_body text, p_submit boolean) returns void
language plpgsql security definer set search_path = public as $$
declare a assessments; team uuid; cur text;
begin
  select x.* into a from assessments x join questions q on q.assessment_id = x.id where q.id = p_question;
  team := my_team(a.course_id);
  if team is null or a.kind <> 'rat' or a.status <> 'trat' then raise exception 'Appeals are not open'; end if;
  if not exists (select 1 from burns where question_id = p_question and team_id = team) then
    raise exception 'Mark this question as a burning question first';
  end if;
  select status into cur from appeals where question_id = p_question and team_id = team;
  if cur is not null and cur <> 'draft' then raise exception 'This appeal was already submitted'; end if;
  if p_submit and length(trim(coalesce(p_body,''))) < 20 then
    raise exception 'Write a few sentences before submitting';
  end if;
  insert into appeals(question_id, team_id, body, status, updated_by)
  values (p_question, team, coalesce(p_body,''), case when p_submit then 'submitted' else 'draft' end, me())
  on conflict (question_id, team_id) do update
    set body = excluded.body, status = excluded.status, updated_by = me(), updated_at = now();
end $$;

create or replace function public.review_appeal(p_question uuid, p_team uuid, p_status text, p_note text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if not is_instructor(course_of_question(p_question)) then raise exception 'Instructors only'; end if;
  if p_status not in ('approved','denied','submitted') then raise exception 'Bad status'; end if;
  update appeals set status = p_status, instructor_note = p_note, updated_at = now()
   where question_id = p_question and team_id = p_team;
  if not found then raise exception 'No appeal found'; end if;
end $$;

-- Reset a team's work on one question (fix a mis-click). Instructor only.
create or replace function public.reset_team_question(p_question uuid, p_team uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not is_instructor(course_of_question(p_question)) then raise exception 'Instructors only'; end if;
  delete from team_progress where question_id = p_question and team_id = p_team;
  delete from team_attempts where question_id = p_question and team_id = p_team;
  delete from team_picks    where question_id = p_question and team_id = p_team;
end $$;

-- ---------- scoring --------------------------------------------------
-- Team score per question:
--   approved appeal  → full points (number of options)
--   immediate        → options − wrong tries, if solved; 0 if never solved
--   simultaneous     → full points if the locked answer is right, else 0
create or replace function public.team_question_scores(p_assessment uuid)
returns table(question_id uuid, qpos int, team_id uuid, team_name text,
              tries int, first_choice int, solved boolean, correct int,
              points int, max_points int, burns int, appeal_status text)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare a assessments;
begin
  select * into a from assessments where id = p_assessment;
  if not (is_instructor(a.course_id)
          or (is_enrolled(a.course_id) and (a.scores_released or a.status = 'closed'))) then
    raise exception 'Scores are not available yet';
  end if;
  return query
  select q.id, q.position, t.id, t.name,
         coalesce(cardinality(p.tried), 0),
         p.tried[1],
         coalesce(p.solved, false),
         k.correct,
         case
           when ap.status = 'approved' then cardinality(q.options)
           when a.feedback = 'simultaneous' then
             case when p.tried[1] = k.correct then cardinality(q.options) else 0 end
           when coalesce(p.solved, false) then greatest(cardinality(q.options) - (cardinality(p.tried) - 1), 0)
           else 0
         end,
         cardinality(q.options),
         (select count(*)::int from burns b where b.question_id = q.id and b.team_id = t.id),
         ap.status
  from questions q
  cross join teams t
  left join team_progress p on p.question_id = q.id and p.team_id = t.id
  left join answer_keys  k on k.question_id = q.id
  left join appeals     ap on ap.question_id = q.id and ap.team_id = t.id
  where q.assessment_id = a.id and t.course_id = a.course_id
    and (is_instructor(a.course_id) or t.id = my_team(a.course_id))
  order by q.position, t.name;
end $$;

-- One row per student: iRAT and team scores for an assessment.
create or replace function public.assessment_scores(p_assessment uuid)
returns table(email text, name text, team_name text,
              irat int, irat_max int, irat_submitted boolean,
              team_score int, team_max int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare a assessments;
begin
  select * into a from assessments where id = p_assessment;
  if not (is_instructor(a.course_id)
          or (is_enrolled(a.course_id) and (a.scores_released or a.status = 'closed'))) then
    raise exception 'Scores are not available yet';
  end if;
  return query
  with ts as (select s.team_id, sum(s.points)::int pts, sum(s.max_points)::int mx
              from team_question_scores(p_assessment) s group by s.team_id),
       mx as (select coalesce(sum(cardinality(options)),0)::int m from questions where assessment_id = a.id),
       ir as (select r.email, sum(coalesce(r.allocation[k.correct + 1], 0))::int pts
              from irat_responses r join answer_keys k on k.question_id = r.question_id
              where r.assessment_id = a.id group by r.email)
  select e.email, e.name, t.name,
         case when a.kind = 'rat' then coalesce(ir.pts, 0) end,
         case when a.kind = 'rat' then (select m from mx) end,
         exists (select 1 from irat_submissions s where s.assessment_id = a.id and s.email = e.email),
         ts.pts, coalesce(ts.mx, (select m from mx))
  from enrollments e
  left join teams t on t.id = e.team_id
  left join ts on ts.team_id = e.team_id
  left join ir on ir.email = e.email
  where e.course_id = a.course_id
    and (is_instructor(a.course_id) or e.email = me())
  order by t.name nulls last, e.name;
end $$;

-- ---------- privileges -----------------------------------------------
revoke all on all tables    in schema public from anon;
revoke all on all functions in schema public from anon, public;
grant execute on all functions in schema public to authenticated;
revoke execute on function public._team_context(uuid) from authenticated;
-- Writes that bypass RLS happen only through the functions above:
revoke insert, update, delete on public.irat_responses, public.irat_submissions,
  public.team_picks, public.team_progress, public.team_attempts, public.burns,
  public.appeals, public.logins, public.app_instructors from authenticated;
grant delete on public.irat_responses, public.irat_submissions,
  public.team_progress, public.team_attempts to authenticated;  -- RLS limits these to instructors

-- ---------- realtime -------------------------------------------------
alter publication supabase_realtime add table
  public.assessments, public.questions, public.team_picks, public.team_progress,
  public.team_attempts, public.burns, public.appeals, public.irat_submissions;
