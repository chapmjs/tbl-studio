-- =====================================================================
-- TBL Studio — migration 006: students can see their peer feedback any time
-- * New activities release peer feedback to students automatically
--   (you can still untick "Release peer feedback" on any activity).
-- * Existing activities are switched to released too.
-- * my_peer_summary() gives a student their own ratings across the course.
--   To protect anonymity, an activity's averages and comments appear only
--   once at least 2 teammates have rated the student.
-- Run once in Supabase → SQL Editor.
-- =====================================================================

alter table public.assessments alter column peer_released set default true;
update public.assessments set peer_released = true where peer_eval;

create or replace function public.my_peer_summary(p_course uuid)
returns table(assessment_id uuid, title text, created_at timestamptz, n int,
              prepared numeric, contributed numeric, comments text[])
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
begin
  if not is_enrolled(p_course) then raise exception 'Not enrolled'; end if;
  return query
  select a.id, a.title, a.created_at, count(r.*)::int,
         case when count(r.*) >= 2 then round(avg(r.prepared), 1) end,
         case when count(r.*) >= 2 then round(avg(r.contributed), 1) end,
         case when count(r.*) >= 2
              then coalesce(array_agg(r.comment_peer order by random()) filter (where r.comment_peer <> ''), '{}')
              else '{}'::text[] end
  from assessments a
  join peer_reviews r on r.assessment_id = a.id and r.reviewee = me()
  where a.course_id = p_course and a.peer_eval and a.peer_released and assessment_live(a.id)
  group by a.id, a.title, a.created_at
  order by a.created_at;
end $$;

revoke all on function public.my_peer_summary(uuid) from anon, public;
grant execute on function public.my_peer_summary(uuid) to authenticated;
