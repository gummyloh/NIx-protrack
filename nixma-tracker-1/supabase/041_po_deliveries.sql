-- 041: Delivery status per PO, from procurement's own Excel list. Deliberately
-- has no price column, so every project member can see it (My Work page).
create table nixma.po_deliveries (
  project_id    text not null references nixma.projects(id) on delete cascade,
  po_number     text not null,
  po_date       date,
  supplier      text not null,
  requestor     text,
  status        text not null default 'pending' check (status in ('pending', 'check_balance', 'delivered')),
  eta           date,
  received_date date,
  remark        text,
  list_date     date not null,           -- date of the Excel list this row came from
  updated_at    timestamptz not null default now(),
  primary key (project_id, po_number)
);
alter table nixma.po_deliveries enable row level security;
create policy "project members read" on nixma.po_deliveries for select to authenticated
  using ((select nixma.can_i_access_project(project_id)));
create policy "purchasing roles add" on nixma.po_deliveries for insert to authenticated
  with check ((select nixma.can_i_see_procurement(project_id)));
create policy "purchasing roles change" on nixma.po_deliveries for update to authenticated
  using ((select nixma.can_i_see_procurement(project_id))) with check ((select nixma.can_i_see_procurement(project_id)));
revoke all on nixma.po_deliveries from public, anon, authenticated;
grant select, insert, update on nixma.po_deliveries to authenticated;
grant all on nixma.po_deliveries to service_role;
