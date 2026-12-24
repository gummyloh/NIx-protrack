-- 041: Open list, and PO delivery status from procurement's Excel.
-- No price column in either, so every project member can see them.

create table nixma.open_items (
  id            bigint generated always as identity primary key,
  project_id    text not null references nixma.projects(id) on delete cascade,
  item_no       integer not null,          -- per project, set by the trigger below
  action        text not null check (length(trim(action)) > 0),
  owner         text,
  promised_date date,                      -- when the owner says it will be ready
  needed_by     date,                      -- when the project needs it
  status        text not null default 'open' check (status in ('open', 'in_progress', 'waiting', 'done')),
  needed_for    text not null default 'not_sure' check (needed_for in ('fat', 'after_fat', 'not_sure')),
  area          text check (area in ('mechanical', 'software', 'testing', 'purchasing', 'customer')),
  latest_update text,
  raised_on     date not null default (now() at time zone 'Asia/Kuala_Lumpur')::date,
  done_on       date,
  created_by    uuid default auth.uid(),
  updated_by    uuid,
  updated_at    timestamptz not null default now(),
  unique (project_id, item_no)
);

create or replace function nixma.open_items_before_write() returns trigger
language plpgsql set search_path = nixma as $fn$
begin
  if tg_op = 'INSERT' then
    -- One at a time per project, so two people adding together never clash on a number.
    perform pg_advisory_xact_lock(hashtext('open_items:' || new.project_id));
    if new.item_no is null then
      select coalesce(max(item_no), 0) + 1 into new.item_no from open_items where project_id = new.project_id;
    end if;
  else
    new.project_id := old.project_id;
    new.item_no := old.item_no;
  end if;
  new.owner := nullif(trim(new.owner), '');
  if new.status = 'done' then
    new.done_on := coalesce(new.done_on, (now() at time zone 'Asia/Kuala_Lumpur')::date);
  else
    new.done_on := null;
  end if;
  new.updated_by := auth.uid();
  new.updated_at := now();
  return new;
end
$fn$;
create trigger open_items_before_write before insert or update on nixma.open_items
  for each row execute function nixma.open_items_before_write();

alter table nixma.open_items enable row level security;
create policy "project members" on nixma.open_items for all to authenticated
  using ((select nixma.can_i_access_project(project_id))) with check ((select nixma.can_i_access_project(project_id)));

create table nixma.po_deliveries (
  project_id    text not null references nixma.projects(id) on delete cascade,
  po_number     text not null,
  po_date       date,
  supplier      text not null,
  requestor     text,
  status        text not null check (status in ('pending', 'check_balance', 'delivered')),
  eta           date,
  received_date date,
  remark        text,
  list_date     date not null,             -- date of the Excel list this came from
  primary key (project_id, po_number)
);
create table nixma.po_lines (
  id            bigint generated always as identity primary key,
  project_id    text not null,
  po_number     text not null,
  code          text not null,
  qty           numeric not null default 0,
  uom           text,
  qty_received  numeric not null default 0,
  qty_open      numeric not null default 0,
  received_date date,
  eta           date,
  foreign key (project_id, po_number) references nixma.po_deliveries(project_id, po_number) on delete cascade
);
create index po_lines_po on nixma.po_lines (project_id, po_number);

alter table nixma.po_deliveries enable row level security;
alter table nixma.po_lines enable row level security;
create policy "project members read" on nixma.po_deliveries for select to authenticated
  using ((select nixma.can_i_access_project(project_id)));
create policy "project members read" on nixma.po_lines for select to authenticated
  using ((select nixma.can_i_access_project(project_id)));

-- Swaps the whole list in one step: either the new file is in, or the old list stays.
create or replace function nixma.replace_po_list(p_project_id text, p_list_date date, p_pos jsonb, p_lines jsonb)
returns integer language plpgsql security definer set search_path = nixma as $fn$
begin
  if not coalesce(can_i_see_procurement(p_project_id), false) then
    raise exception 'Only admin, finance and procurement can update the PO list';
  end if;
  if jsonb_array_length(p_pos) = 0 then
    raise exception 'The list has no POs';
  end if;
  delete from po_deliveries where project_id = p_project_id;
  insert into po_deliveries (project_id, po_number, po_date, supplier, requestor, status, eta, received_date, remark, list_date)
  select p_project_id, x.po_number, x.po_date, x.supplier, x.requestor, x.status, x.eta, x.received_date, x.remark, p_list_date
  from jsonb_to_recordset(p_pos) as x(po_number text, po_date date, supplier text, requestor text, status text, eta date, received_date date, remark text);
  insert into po_lines (project_id, po_number, code, qty, uom, qty_received, qty_open, received_date, eta)
  select p_project_id, x.po_number, x.code, x.qty, x.uom, x.qty_received, x.qty_open, x.received_date, x.eta
  from jsonb_to_recordset(p_lines) as x(po_number text, code text, qty numeric, uom text, qty_received numeric, qty_open numeric, received_date date, eta date);
  return jsonb_array_length(p_pos);
end
$fn$;

revoke all on nixma.open_items, nixma.po_deliveries, nixma.po_lines from public, anon, authenticated;
grant select, insert, update on nixma.open_items to authenticated;
grant select on nixma.po_deliveries, nixma.po_lines to authenticated;
grant all on nixma.open_items, nixma.po_deliveries, nixma.po_lines to service_role;
revoke execute on function nixma.open_items_before_write() from public, anon, authenticated;
revoke execute on function nixma.replace_po_list(text, date, jsonb, jsonb) from public, anon;
grant execute on function nixma.replace_po_list(text, date, jsonb, jsonb) to authenticated, service_role;
