-- =====================================================================
-- TBL Studio — migration 013: keys for team model questions
-- You can attach a key model to a modeler question in an application
-- exercise. Students can read it once you click "Reveal answer" for that
-- question (or close the activity); homework keys still open only after closing.
-- Run once in Supabase → SQL Editor (after 012).
-- =====================================================================

drop policy if exists read on public.model_keys;
create policy read on public.model_keys for select using (
  is_instructor(course_of_question(question_id))
  or exists (select 1 from questions q join assessments a on a.id = q.assessment_id
             where q.id = question_id and is_enrolled(a.course_id)
               and (a.status = 'closed' or (a.kind = 'ae' and q.reveal = 'answer'))));
