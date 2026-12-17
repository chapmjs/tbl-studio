-- =====================================================================
-- TBL Studio — migration 004: show a team how it spread its iRAT points
-- During the tRAT, each option shows the share of the team's iRAT points
-- placed on it. Individual answers stay private.
-- Run once in Supabase → SQL Editor.
-- =====================================================================

create or replace function public.team_irat_spread(p_assessment uuid)
returns table(question_id uuid, option_index int, points int, total int)
language plpgsql stable security definer set search_path = public as $$
#variable_conflict use_column
declare a assessments; team uuid;
begin
  select * into a from assessments where id = p_assessment;
  if a.id is null or a.kind <> 'rat' or a.status not in ('trat', 'closed') then return; end if;
  team := my_team(a.course_id);
  if team is null and not is_instructor(a.course_id) then return; end if;
  return query
  with mine as (
    select r.question_id, r.allocation
    from irat_responses r join enrollments e on e.email = r.email and e.course_id = a.course_id
    where r.assessment_id = a.id and e.team_id = team
  )
  select m.question_id, (o.ord - 1)::int, sum(o.v)::int,
         (sum(sum(o.v)) over (partition by m.question_id))::int
  from mine m, unnest(m.allocation) with ordinality as o(v, ord)
  group by m.question_id, o.ord
  order by 1, 2;
end $$;

revoke all on function public.team_irat_spread(uuid) from anon, public;
grant execute on function public.team_irat_spread(uuid) to authenticated;

-- ---------------------------------------------------------------------
-- tRAT order: a team can't pick or answer a question until it has
-- answered every earlier question correctly.
-- ---------------------------------------------------------------------
create or replace function public.enforce_trat_order() returns trigger
language plpgsql security definer set search_path = public as $$
declare v_kind text; v_aid uuid; qpos int;
begin
  select x.kind, x.id, q.position into v_kind, v_aid, qpos
  from questions q join assessments x on x.id = q.assessment_id where q.id = new.question_id;
  if v_kind = 'rat' and exists (
    select 1 from questions q2
    left join team_progress p on p.question_id = q2.id and p.team_id = new.team_id
    where q2.assessment_id = v_aid and q2.position < qpos and not coalesce(p.solved, false)
  ) then
    raise exception 'Finish the earlier questions first';
  end if;
  return new;
end $$;

drop trigger if exists enforce_trat_order on public.team_picks;
create trigger enforce_trat_order before insert or update on public.team_picks
  for each row execute function public.enforce_trat_order();
drop trigger if exists enforce_trat_order on public.team_attempts;
create trigger enforce_trat_order before insert on public.team_attempts
  for each row execute function public.enforce_trat_order();
revoke all on function public.enforce_trat_order() from anon, public;
