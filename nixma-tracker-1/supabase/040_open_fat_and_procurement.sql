-- 040: Give signed-in users the table access that seven pages were missing,
-- with prices limited to admin, finance and procurement.

-- Who may see purchasing data and prices.
create or replace function nixma.can_i_see_procurement(p_project_id text) returns boolean
language sql stable security definer set search_path = nixma as $fn$
  select nixma.can_access_project(p_project_id, auth.uid())
    and exists (
      select 1 from nixma.profiles
      where id = auth.uid() and approved and (is_admin or role::text in ('admin', 'finance', 'procurement'))
    );
$fn$;
revoke execute on function nixma.can_i_see_procurement(text) from public, anon;
grant execute on function nixma.can_i_see_procurement(text) to authenticated, service_role;

-- Procurement tables: replace "any project member" with the rule above.
do $do$
declare t text;
begin
  foreach t in array array['procurement_suppliers', 'procurement_rfq', 'procurement_quotes', 'procurement_pos',
                           'procurement_fab_items', 'procurement_budget', 'procurement_po_photos'] loop
    execute format('drop policy if exists "team members" on nixma.%I', t);
    execute format('create policy "purchasing roles" on nixma.%I for all to authenticated
      using ((select nixma.can_i_see_procurement(project_id))) with check ((select nixma.can_i_see_procurement(project_id)))', t);
    execute format('grant select, insert, update on nixma.%I to authenticated', t);
    execute format('grant usage on sequence nixma.%I to authenticated', t || '_id_seq');
  end loop;
end
$do$;

-- Delivery photos show what was bought: same rule as the POs.
drop policy if exists "project members view photos" on storage.objects;
drop policy if exists "project members upload photos" on storage.objects;
create policy "project members view photos" on storage.objects for select to authenticated using (
  (bucket_id = 'project-photos' and (select nixma.can_i_access_project(split_part(name, '/', 1))))
  or (bucket_id = 'delivery-photos' and (select nixma.can_i_see_procurement(split_part(name, '/', 1)))));
create policy "project members upload photos" on storage.objects for insert to authenticated with check (
  (bucket_id = 'project-photos' and (select nixma.can_i_access_project(split_part(name, '/', 1))))
  or (bucket_id = 'delivery-photos' and (select nixma.can_i_see_procurement(split_part(name, '/', 1)))));

-- FAT: members of that project only (before, any approved account could edit any project's FAT).
drop policy if exists fat_records_select on nixma.fat_records;
drop policy if exists fat_records_insert on nixma.fat_records;
drop policy if exists fat_records_update on nixma.fat_records;
drop policy if exists fat_checklist_select on nixma.fat_checklist_items;
drop policy if exists fat_checklist_insert on nixma.fat_checklist_items;
drop policy if exists fat_checklist_update on nixma.fat_checklist_items;
create policy "project members" on nixma.fat_records for all to authenticated
  using ((select nixma.can_i_access_project(project_id))) with check ((select nixma.can_i_access_project(project_id)));
create policy "project members" on nixma.fat_checklist_items for all to authenticated
  using (exists (select 1 from nixma.fat_records f where f.id = fat_id and nixma.can_i_access_project(f.project_id)))
  with check (exists (select 1 from nixma.fat_records f where f.id = fat_id and nixma.can_i_access_project(f.project_id)));
grant select, insert, update on nixma.fat_records, nixma.fat_checklist_items to authenticated;

-- The app saves a passed item as 'ok', which this check used to reject.
alter table nixma.fat_checklist_items drop constraint if exists fat_checklist_items_status_check;
alter table nixma.fat_checklist_items add constraint fat_checklist_items_status_check
  check (status in ('pending', 'ok', 'pass', 'fail', 'na'));

-- Progress, Helium, Alerts and the saved risk digest: existing policies already check the project.
grant select, insert, update, delete on nixma.progress_nodes to authenticated;
grant select, insert on nixma.helium_test_results to authenticated;
grant select, insert, update on nixma.project_alert_config to authenticated;
grant select on nixma.ai_risk_digests to authenticated;
grant usage on sequence nixma.helium_test_results_id_seq, nixma.progress_nodes_id_seq to authenticated;
