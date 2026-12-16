-- =====================================================================
-- TBL Studio — migration 002: peer evaluation after team activities
-- Run once in Supabase → SQL Editor (after schema.sql).
-- =====================================================================

alter table public.assessments
  add column if not exists peer_eval     boolean not null default true,
  add column if not exists peer_released boolean not null default false;

create table if not exists public.peer_reviews (
  assessment_id      uuid not null references public.assessments on delete cascade,
  team_id            uuid not null references public.teams on delete cascade,
  reviewer           text not null,
  reviewee           text not null,
  prepared           int  not null check (prepared between 1 and 5),
  contributed        int  not null check (contributed between 1 and 5),
  comment_peer       text not null default '',   -- shown to the teammate, anonymously, once released
  comment_instructor text not null default '',   -- only instructors see this
  submitted_at       timestamptz not null default now(),
  primary key (assessment_id, reviewer, reviewee),
  check (reviewer <> reviewee)
);
create index if not exists peer_reviews_reviewee on public.peer_reviews (assessment_id, reviewee);

alter table public.peer_reviews enable row level security;
drop policy if exists read on public.peer_reviews;
create policy read on public.peer_reviews for select
  using (reviewer = me() or is_instructor(course_of_assessment(assessment_id)));
revoke insert, update, delete on public.peer_reviews from authenticated;
grant select on public.peer_reviews to authenticated;
revoke all on public.peer_reviews from anon;

-- Is the caller's team done with this activity (or is it closed)?
create or replace function public.peer_eval_open(p_assessment uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare a assessments; team uuid;
begin
  select * into a from assessments where id = p_assessment;
  if a.id is null or not a.peer_eval then return false; end if;
  team := my_team(a.course_id);
  if team is null then return false; end if;
  if a.status = 'closed' then return true; end if;
  if not ((a.kind = 'rat' and a.status = 'trat') or (a.kind = 'ae' and a.status = 'open')) then return false; end if;
  return not exists (
    select 1 from questions q
    left join team_progress p on p.question_id = q.id and p.team_id = team
    where q.assessment_id = a.id and not coalesce(p.solved, false));
end $$;

-- p_reviews = [{"reviewee": "x@byui.edu", "prepared": 4, "contributed": 5,
--               "comment_peer": "...", "comment_instructor": "..."}, ...]
create or replace function public.submit_peer_eval(p_assessment uuid, p_reviews jsonb) returns void
language plpgsql security definer set search_path = public as $$
declare a assessments; team uuid; r jsonb; mates text[]; got text[] := '{}';
begin
  select * into a from assessments where id = p_assessment;
  if not peer_eval_open(p_assessment) then raise exception 'Peer evaluation is not open for your team yet'; end if;
  team := my_team(a.course_id);
  if exists (select 1 from peer_reviews where assessment_id = a.id and reviewer = me()) then
    raise exception 'You already submitted this peer evaluation';
  end if;
  select array_agg(email order by email) into mates from enrollments
   where course_id = a.course_id and team_id = team and email <> me();
  for r in select * from jsonb_array_elements(p_reviews) loop
    if not (r->>'reviewee' = any(mates)) then raise exception 'Unknown teammate %', r->>'reviewee'; end if;
    if (r->>'prepared')::int not between 1 and 5 or (r->>'contributed')::int not between 1 and 5 then
      raise exception 'Ratings must be 1–5';
    end if;
    insert into peer_reviews(assessment_id, team_id, reviewer, reviewee, prepared, contributed, comment_peer, comment_instructor)
    values (a.id, team, me(), r->>'reviewee', (r->>'prepared')::int, (r->>'contributed')::int,
            left(coalesce(r->>'comment_peer', ''), 2000), left(coalesce(r->>'comment_instructor', ''), 2000));
    got := got || (r->>'reviewee');
  end loop;
  if cardinality(got) <> coalesce(cardinality(mates), 0) then
    raise exception 'Please rate every teammate';
  end if;
end $$;

-- What a student sees about themselves once you release results (no reviewer names).
create or replace function public.my_peer_feedback(p_assessment uuid)
returns table(n int, prepared numeric, contributed numeric, comments text[])
language plpgsql stable security definer set search_path = public as $$
declare a assessments;
begin
  select * into a from assessments where id = p_assessment;
  if not (is_enrolled(a.course_id) and a.peer_released) then raise exception 'Not released yet'; end if;
  return query
  select count(*)::int, round(avg(r.prepared), 1), round(avg(r.contributed), 1),
         coalesce(array_agg(r.comment_peer order by random()) filter (where r.comment_peer <> ''), '{}')
  from peer_reviews r where r.assessment_id = a.id and r.reviewee = me();
end $$;

-- Instructor summary: one row per student for an activity, or for the whole course when p_assessment is null.
create or replace function public.peer_summary(p_course uuid, p_assessment uuid)
returns table(email text, name text, team_name text, received int, prepared numeric, contributed numeric,
              given int, expected int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_instructor(p_course) then raise exception 'Instructors only'; end if;
  return query
  select e.email, e.name, t.name,
         (select count(*)::int from peer_reviews r join assessments x on x.id = r.assessment_id
           where r.reviewee = e.email and x.course_id = p_course and (p_assessment is null or r.assessment_id = p_assessment)),
         (select round(avg(r.prepared), 2) from peer_reviews r join assessments x on x.id = r.assessment_id
           where r.reviewee = e.email and x.course_id = p_course and (p_assessment is null or r.assessment_id = p_assessment)),
         (select round(avg(r.contributed), 2) from peer_reviews r join assessments x on x.id = r.assessment_id
           where r.reviewee = e.email and x.course_id = p_course and (p_assessment is null or r.assessment_id = p_assessment)),
         (select count(distinct r.assessment_id)::int from peer_reviews r join assessments x on x.id = r.assessment_id
           where r.reviewer = e.email and x.course_id = p_course and (p_assessment is null or r.assessment_id = p_assessment)),
         (select count(*)::int from assessments x where x.course_id = p_course and x.peer_eval and x.status <> 'draft'
           and (p_assessment is null or x.id = p_assessment))
  from enrollments e left join teams t on t.id = e.team_id
  where e.course_id = p_course
  order by t.name nulls last, e.name;
end $$;

revoke all on function public.peer_eval_open(uuid), public.submit_peer_eval(uuid, jsonb),
  public.my_peer_feedback(uuid), public.peer_summary(uuid, uuid) from anon, public;
grant execute on function public.peer_eval_open(uuid), public.submit_peer_eval(uuid, jsonb),
  public.my_peer_feedback(uuid), public.peer_summary(uuid, uuid) to authenticated;
