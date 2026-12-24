-- 039: Security lockdown. Applied to the live database on 24 Dec 2026.


-- 1. Photos: only approved members of the project named in the file path.
drop policy if exists "anyone can view project photos" on storage.objects;
drop policy if exists "anyone can upload project photos" on storage.objects;
drop policy if exists "anyone can delete project photos" on storage.objects;
drop policy if exists "delivery photos read" on storage.objects;
drop policy if exists "delivery photos upload" on storage.objects;

create policy "project members view photos" on storage.objects for select to authenticated
  using (bucket_id in ('project-photos', 'delivery-photos')
         and (select nixma.can_i_access_project(split_part(name, '/', 1))));
create policy "project members upload photos" on storage.objects for insert to authenticated
  with check (bucket_id in ('project-photos', 'delivery-photos')
         and (select nixma.can_i_access_project(split_part(name, '/', 1))));
create policy "project members delete photos" on storage.objects for delete to authenticated
  using (bucket_id = 'project-photos'
         and (select nixma.can_i_access_project(split_part(name, '/', 1))));

-- 2. Old punch list table (unused since 015): data kept, no access through the API.
drop policy if exists "punch list readable by anyone with anon key" on nixma.punch_list_items;
drop policy if exists "punch list updatable by anyone with anon key" on nixma.punch_list_items;
revoke all on nixma.punch_list_items from anon, authenticated;

-- 3. Nobody who is signed out reads or writes any table directly.
revoke all on all tables in schema nixma from anon;

-- 4. No email address is an automatic admin any more.
create or replace function nixma.handle_new_user() returns trigger
language plpgsql security definer set search_path = nixma as $fn$
declare
  has_invite boolean;
begin
  has_invite := exists (select 1 from nixma.project_invites where email = lower(new.email));

  insert into nixma.profiles (id, email, full_name, approved, is_admin)
  values (new.id, new.email, coalesce(new.raw_user_meta_data ->> 'full_name', ''), has_invite, false)
  on conflict (id) do nothing;

  if has_invite then
    insert into nixma.project_members (project_id, user_id)
    select pi.project_id, new.id from nixma.project_invites pi where pi.email = lower(new.email)
    on conflict do nothing;
    delete from nixma.project_invites where email = lower(new.email);
  end if;
  return new;
end;
$fn$;

-- 5. A member whose approval is withdrawn loses project access too.
create or replace function nixma.can_access_project(p_project_id text, p_uid uuid) returns boolean
language sql stable security definer set search_path = nixma as $fn$
  select nixma.is_approved_admin(p_uid)
    or exists (
      select 1 from nixma.project_members pm
      join nixma.projects p on p.id = pm.project_id
      join nixma.profiles pr on pr.id = pm.user_id and pr.approved
      where pm.project_id = p_project_id and pm.user_id = p_uid and p.deleted_at is null
    );
$fn$;

-- 6. Customer PIN: wrong guesses are limited in the database itself (60 an hour in
--    total), so calling the database directly no longer gets round the limit.
--    Private links (access tokens) are not affected.
create table nixma.pin_failures (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now()
);
create index idx_pin_failures_time on nixma.pin_failures (created_at);
alter table nixma.pin_failures enable row level security;

-- p_project_id null = find the project that this PIN belongs to.
create function nixma._check_pin(p_project_id text, p_password text) returns text
language plpgsql volatile security definer set search_path = nixma as $fn$
declare
  v_id text;
begin
  if p_password is null or p_password = '' then return null; end if;
  perform pg_advisory_xact_lock(hashtext('nixma_pin_check'));
  delete from nixma.pin_failures where created_at < now() - interval '1 day';
  if (select count(*) from nixma.pin_failures where created_at > now() - interval '1 hour') >= 60 then
    return null;
  end if;
  select id into v_id from nixma.projects
  where (p_project_id is null or id = p_project_id)
    and deleted_at is null and not coalesce(is_template, false)
    and customer_password = extensions.crypt(p_password, customer_password)
  limit 1;
  if v_id is null then insert into nixma.pin_failures default values; end if;
  return v_id;
end;
$fn$;

create or replace function nixma.find_project_by_customer_password(p_password text) returns text
language sql volatile security definer set search_path = nixma as $fn$
  select nixma._check_pin(null, p_password);
$fn$;

create or replace function nixma.verify_customer_password(p_project_id text, p_password text) returns boolean
language sql volatile security definer set search_path = nixma as $fn$
  select p_project_id is not null and nixma._check_pin(p_project_id, p_password) is not null;
$fn$;

create or replace function nixma.get_client_project(p_project_id text, p_password text)
returns table(name text, customer text, project_code text, kickoff_date date, target_buyoff_date date, target_end_date date)
language sql volatile security definer set search_path = nixma as $fn$
  select p.name, p.customer, p.project_code, p.kickoff_date, p.target_buyoff_date, p.target_end_date
  from nixma.projects p
  where p.id = p_project_id and (select nixma.verify_customer_password(p_project_id, p_password));
$fn$;

create or replace function nixma.get_latest_client_update(p_project_id text, p_password text)
returns table(published_at timestamptz, note text, snapshot jsonb)
language sql volatile security definer set search_path = nixma as $fn$
  select u.published_at, u.note, u.snapshot from nixma.client_updates u
  where u.project_id = p_project_id and (select nixma.verify_customer_password(p_project_id, p_password))
  order by u.published_at desc limit 1;
$fn$;

create or replace function nixma.list_client_meeting_notes(p_project_id text, p_password text)
returns setof nixma.meeting_notes
language sql volatile security definer set search_path = nixma as $fn$
  select mn.* from nixma.meeting_notes mn
  where mn.project_id = p_project_id and mn.audience = 'client'
    and (select nixma.verify_customer_password(p_project_id, p_password))
  order by mn.meeting_date desc, mn.created_at desc;
$fn$;

create or replace function nixma.list_client_photos(p_project_id text, p_password text)
returns table(id uuid, storage_path text, caption text, taken_date date)
language sql volatile security definer set search_path = nixma as $fn$
  select ph.id, ph.storage_path, ph.caption, ph.taken_date from nixma.photos ph
  where ph.project_id = p_project_id and ph.visible_to_customer = true
    and (select nixma.verify_customer_password(p_project_id, p_password))
  order by ph.taken_date desc, ph.created_at desc;
$fn$;

create or replace function nixma.list_client_bom(p_project_id text, p_password text)
returns table(id bigint, module_name text, module_seq integer, station_name text, station_seq integer, sub_assembly text, discipline text, description text, part_no text, manufacturer text, total_qty numeric, unit text, drawing_no text, client_status text, eta date)
language sql volatile security definer set search_path = nixma as $fn$
  select r.* from nixma._client_bom_rows(p_project_id) r
  where (select nixma.verify_customer_password(p_project_id, p_password));
$fn$;

-- 7. Functions: signed-out visitors keep only what the customer pages need.
revoke execute on all functions in schema nixma from public, anon;
grant execute on all functions in schema nixma to authenticated, service_role;
revoke execute on function
  nixma._check_pin(text, text), nixma._client_bom_rows(text), nixma.generate_unique_customer_pin(),
  nixma.recompute_task_percent_from_punch_items(integer), nixma.handle_new_user(), nixma.log_task_change(),
  nixma.trg_sync_task_percent_from_punch_items()
from authenticated;
grant execute on function
  nixma.check_login_rate_limit(text, integer, integer),
  nixma.find_project_by_customer_password(text), nixma.find_project_by_access_token(text),
  nixma.get_client_project(text, text), nixma.get_client_project_by_token(text, text),
  nixma.get_latest_client_update(text, text), nixma.get_latest_client_update_by_token(text, text),
  nixma.list_client_meeting_notes(text, text), nixma.list_client_meeting_notes_by_token(text, text),
  nixma.list_client_photos(text, text), nixma.list_client_photos_by_token(text, text),
  nixma.list_client_bom(text, text), nixma.list_client_bom_by_token(text, text)
to anon;


