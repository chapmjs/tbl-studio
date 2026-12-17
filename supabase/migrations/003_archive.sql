-- =====================================================================
-- TBL Studio — migration 003: archive courses and activities
-- Archived items disappear for students but every row is kept, so they can
-- be restored. Permanent delete is still available for archived items.
-- Run once in Supabase → SQL Editor.
-- =====================================================================

alter table public.courses     add column if not exists archived_at timestamptz;
alter table public.assessments add column if not exists archived_at timestamptz;

-- Students: hide archived courses, and activities that are archived or in an archived course.
create or replace function public.assessment_live(p uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from assessments a join courses c on c.id = a.course_id
                 where a.id = p and a.archived_at is null and c.archived_at is null)
$$;

drop policy if exists read on public.courses;
create policy read on public.courses for select
  using (is_instructor(id) or (is_enrolled(id) and archived_at is null));

drop policy if exists read on public.assessments;
create policy read on public.assessments for select
  using (is_instructor(course_id)
         or (is_enrolled(course_id) and status <> 'draft' and assessment_live(id)));

drop policy if exists read on public.questions;
create policy read on public.questions for select using (
  is_instructor(course_of_assessment(assessment_id))
  or exists (select 1 from assessments a where a.id = assessment_id
             and a.status <> 'draft' and is_enrolled(a.course_id) and assessment_live(a.id)));

-- Block any student work on archived activities, whichever function or table it goes through.
create or replace function public.block_archived() returns trigger
language plpgsql security definer set search_path = public as $$
declare j jsonb := to_jsonb(new); aid uuid;
begin
  aid := coalesce((j->>'assessment_id')::uuid,
                  (select assessment_id from questions where id = (j->>'question_id')::uuid));
  if aid is not null and not assessment_live(aid) then
    raise exception 'This activity has been archived';
  end if;
  return new;
end $$;

do $$
declare t text;
begin
  foreach t in array array['irat_responses','irat_submissions','team_picks','team_progress','team_attempts',
                           'burns','appeals','notes','peer_reviews'] loop
    execute format('drop trigger if exists block_archived on public.%I', t);
    execute format('create trigger block_archived before insert or update on public.%I
                    for each row execute function public.block_archived()', t);
  end loop;
end $$;

revoke all on function public.assessment_live(uuid), public.block_archived() from anon, public;
grant execute on function public.assessment_live(uuid) to authenticated;
