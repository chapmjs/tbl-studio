-- =====================================================================
-- TBL Studio — migration 010: peer evaluation opens when the instructor says so
-- * Peer evaluation is something you turn on for one activity per class
--   ("Include a peer evaluation"), then open with a button after discussion.
-- * New activities don't include a peer evaluation unless you tick it.
-- Run once in Supabase → SQL Editor.
-- =====================================================================

alter table public.assessments add column if not exists peer_open boolean not null default false;
alter table public.assessments alter column peer_eval set default false;

-- Activities already closed keep accepting late peer evaluations, as before.
update public.assessments set peer_open = true where peer_eval and status = 'closed';

create or replace function public.peer_eval_open(p_assessment uuid) returns boolean
language plpgsql stable security definer set search_path = public as $$
declare a assessments;
begin
  select * into a from assessments where id = p_assessment;
  if a.id is null or not a.peer_eval or not a.peer_open then return false; end if;
  if a.status = 'draft' or not assessment_live(a.id) then return false; end if;
  return my_team(a.course_id) is not null;
end $$;
