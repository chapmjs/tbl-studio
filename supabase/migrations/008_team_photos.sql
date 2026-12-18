-- =====================================================================
-- TBL Studio — migration 008: photos in team notepads
-- Teams can add photos (e.g. of a whiteboard) to their notepad for a question.
-- Photos are private: only that team and the course's instructors can view them.
-- Run once in Supabase → SQL Editor.
-- =====================================================================

create table if not exists public.note_images (
  id          uuid primary key default gen_random_uuid(),
  question_id uuid not null references public.questions on delete cascade,
  team_id     uuid not null references public.teams on delete cascade,
  path        text not null unique,          -- object path in the team-uploads bucket
  uploaded_by text not null default me(),
  created_at  timestamptz not null default now()
);
create index if not exists note_images_q on public.note_images (question_id, team_id);

alter table public.note_images enable row level security;
drop policy if exists read on public.note_images;
drop policy if exists ins  on public.note_images;
drop policy if exists del  on public.note_images;
create policy read on public.note_images for select
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
create policy ins on public.note_images for insert
  with check (is_my_team(team_id) and uploaded_by = me() and path like team_id::text || '/%');
create policy del on public.note_images for delete
  using (is_my_team(team_id) or is_instructor(course_of_team(team_id)));
revoke all on public.note_images from anon;
grant select, insert, delete on public.note_images to authenticated;

drop trigger if exists block_archived on public.note_images;
create trigger block_archived before insert on public.note_images
  for each row execute function public.block_archived();

-- Let the projector follow notepads and photos live.
do $$ begin
  begin alter publication supabase_realtime add table public.notes; exception when duplicate_object then null; end;
  begin alter publication supabase_realtime add table public.note_images; exception when duplicate_object then null; end;
end $$;

-- ---------- private photo storage --------------------------------------
-- Object names are  <team_id>/<question_id>/<random>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('team-uploads', 'team-uploads', false, 8388608,
        array['image/jpeg', 'image/png', 'image/webp', 'image/gif'])
on conflict (id) do nothing;

create or replace function public.team_of_object(p_name text) returns uuid
language plpgsql immutable as $$
begin
  return split_part(p_name, '/', 1)::uuid;
exception when others then
  return null;
end $$;

drop policy if exists "TBL team photo upload" on storage.objects;
create policy "TBL team photo upload" on storage.objects for insert to authenticated
  with check (bucket_id = 'team-uploads' and public.is_my_team(public.team_of_object(name)));
drop policy if exists "TBL team photo view" on storage.objects;
create policy "TBL team photo view" on storage.objects for select to authenticated
  using (bucket_id = 'team-uploads'
         and (public.is_my_team(public.team_of_object(name))
              or public.is_instructor(public.course_of_team(public.team_of_object(name)))));
drop policy if exists "TBL team photo delete" on storage.objects;
create policy "TBL team photo delete" on storage.objects for delete to authenticated
  using (bucket_id = 'team-uploads'
         and (public.is_my_team(public.team_of_object(name))
              or public.is_instructor(public.course_of_team(public.team_of_object(name)))));

grant execute on function public.team_of_object(text) to authenticated;
