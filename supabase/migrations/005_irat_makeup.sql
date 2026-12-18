-- =====================================================================
-- TBL Studio — migration 005: makeup iRATs for absent students
-- An instructor can reopen the iRAT for one student after the class has
-- moved on, optionally until a due date. While the makeup is pending, that
-- student can't see the answer key or take part in team answers.
-- Run once in Supabase → SQL Editor.
-- =====================================================================

create table if not exists public.irat_makeups (
  assessment_id uuid not null references public.assessments on delete cascade,
  email         text not null check (email = lower(email)),
  until         timestamptz,                -- null = open until submitted or revoked
  granted_by    text not null default me(),
  granted_at    timestamptz not null default now(),
  primary key (assessment_id, email)
);

alter table public.irat_makeups enable row level security;
drop policy if exists read  on public.irat_makeups;
drop policy if exists write on public.irat_makeups;
create policy read on public.irat_makeups for select
  using (email = me() or is_instructor(course_of_assessment(assessment_id)));
create policy write on public.irat_makeups for all
  using (is_instructor(course_of_assessment(assessment_id)))
  with check (is_instructor(course_of_assessment(assessment_id)));
revoke all on public.irat_makeups from anon;
grant select, insert, update, delete on public.irat_makeups to authenticated;

-- The caller has a makeup that is still open and not yet used.
create or replace function public.makeup_pending(p_assessment uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from irat_makeups m
                 where m.assessment_id = p_assessment and m.email = me()
                   and (m.until is null or m.until > now()))
     and not exists (select 1 from irat_submissions s where s.assessment_id = p_assessment and s.email = me())
$$;

-- iRAT submit: open for everyone during the iRAT phase, or for one student with a makeup.
create or replace function public.submit_irat(p_assessment uuid, p_answers jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare a assessments; q record; alloc int[]; n int; i int; s int;
begin
  select * into a from assessments where id = p_assessment;
  if a.id is null or not is_enrolled(a.course_id) then raise exception 'Not enrolled'; end if;
  if exists (select 1 from irat_submissions where assessment_id = a.id and email = me()) then
    raise exception 'You already submitted this iRAT';
  end if;
  if a.kind <> 'rat' or not (a.status = 'irat' or makeup_pending(a.id)) then
    raise exception 'The iRAT is not open';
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

-- Hide the answer key from a student whose makeup is still pending.
drop policy if exists read on public.answer_keys;
create policy read on public.answer_keys for select using (
  is_instructor(course_of_question(question_id))
  or exists (select 1 from questions q join assessments a on a.id = q.assessment_id
             where q.id = question_id and is_enrolled(a.course_id)
               and (q.reveal = 'answer' or a.status = 'closed')
               and not makeup_pending(a.id)));

-- A student with a pending makeup can't pick or confirm team answers (that would reveal the key).
create or replace function public.block_makeup_team_work() returns trigger
language plpgsql security definer set search_path = public as $$
declare aid uuid;
begin
  select assessment_id into aid from questions where id = new.question_id;
  if makeup_pending(aid) then
    raise exception 'Finish your makeup iRAT before joining your team''s answers';
  end if;
  return new;
end $$;
drop trigger if exists block_makeup on public.team_picks;
create trigger block_makeup before insert or update on public.team_picks
  for each row execute function public.block_makeup_team_work();
drop trigger if exists block_makeup on public.team_attempts;
create trigger block_makeup before insert on public.team_attempts
  for each row execute function public.block_makeup_team_work();

revoke all on function public.makeup_pending(uuid), public.block_makeup_team_work() from anon, public;
grant execute on function public.makeup_pending(uuid) to authenticated;

alter publication supabase_realtime add table public.irat_makeups;
