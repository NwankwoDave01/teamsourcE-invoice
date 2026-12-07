
create or replace function private.accounting_guard_journal_mutation()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if tg_table_name='accounting_journal_entries' then
  if tg_op='DELETE' and old.status in ('posted','reversed') then raise exception 'Posted accounting journals cannot be deleted'; end if;
  if tg_op='UPDATE' and old.status in ('posted','reversed') then
   if not (old.status='posted' and new.status='reversed'
      and (to_jsonb(new)-'status'-'updated_at')=(to_jsonb(old)-'status'-'updated_at')) then
    raise exception 'Posted accounting journals are immutable; use a reversal journal';
   end if;
  end if;
 else
  if tg_op<>'INSERT' then
   if exists(select 1 from public.accounting_journal_entries j where j.id=coalesce(old.journal_entry_id,new.journal_entry_id)
      and j.company_id=coalesce(old.company_id,new.company_id) and j.status in ('posted','reversed')) then
    raise exception 'Journal lines for posted journals are immutable';
   end if;
  end if;
  if tg_op='INSERT' and exists(select 1 from public.accounting_journal_entries j where j.id=new.journal_entry_id and j.company_id=new.company_id and j.status in ('posted','reversed')) then
   raise exception 'Cannot add lines to a posted journal';
  end if;
 end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
drop trigger if exists accounting_journal_header_immutable on public.accounting_journal_entries;
create trigger accounting_journal_header_immutable before update or delete on public.accounting_journal_entries
for each row execute function private.accounting_guard_journal_mutation();
drop trigger if exists accounting_journal_lines_immutable on public.accounting_journal_lines;
create trigger accounting_journal_lines_immutable before insert or update or delete on public.accounting_journal_lines
for each row execute function private.accounting_guard_journal_mutation();

create or replace function private.accounting_guard_allocations()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_total numeric; v_limit numeric; v_status text; v_company uuid; v_doc uuid;
begin
 if tg_table_name='accounting_customer_payment_allocations' then
  v_company:=coalesce(new.company_id,old.company_id); v_doc:=coalesce(new.payment_id,old.payment_id);
  select amount,status into v_limit,v_status from public.accounting_customer_payments where id=v_doc and company_id=v_company for update;
  if not found then raise exception 'Customer payment not found'; end if;
  if v_status<>'draft' then raise exception 'Allocations can only change while payment is draft'; end if;
  select coalesce(sum(amount),0) into v_total from public.accounting_customer_payment_allocations where company_id=v_company and payment_id=v_doc and (tg_op<>'UPDATE' or id<>old.id);
  if tg_op<>'DELETE' then v_total:=v_total+new.amount; end if;
  if v_total>v_limit then raise exception 'Customer payment allocations cannot exceed payment amount'; end if;
 else
  v_company:=coalesce(new.company_id,old.company_id); v_doc:=coalesce(new.payment_id,old.payment_id);
  select amount,status into v_limit,v_status from public.accounting_vendor_payments where id=v_doc and company_id=v_company for update;
  if not found then raise exception 'Vendor payment not found'; end if;
  if v_status<>'draft' then raise exception 'Allocations can only change while payment is draft'; end if;
  select coalesce(sum(amount),0) into v_total from public.accounting_vendor_payment_allocations where company_id=v_company and payment_id=v_doc and (tg_op<>'UPDATE' or id<>old.id);
  if tg_op<>'DELETE' then v_total:=v_total+new.amount; end if;
  if v_total>v_limit then raise exception 'Vendor payment allocations cannot exceed payment amount'; end if;
 end if;
 return case when tg_op='DELETE' then old else new end;
end $$;
drop trigger if exists accounting_customer_allocations_guard on public.accounting_customer_payment_allocations;
create trigger accounting_customer_allocations_guard before insert or update or delete on public.accounting_customer_payment_allocations
for each row execute function private.accounting_guard_allocations();
drop trigger if exists accounting_vendor_allocations_guard on public.accounting_vendor_payment_allocations;
create trigger accounting_vendor_allocations_guard before insert or update or delete on public.accounting_vendor_payment_allocations
for each row execute function private.accounting_guard_allocations();

create or replace function private.accounting_guard_payment_state()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_allocated numeric;
begin
 if old.status in ('confirmed','voided','refunded') and (to_jsonb(new)-'updated_at')<>(to_jsonb(old)-'updated_at') then
  raise exception 'Confirmed or voided payments cannot be edited; use a reversal/refund workflow';
 end if;
 if old.status='draft' and new.status='confirmed' then
  if tg_table_name='accounting_customer_payments' then
   select coalesce(sum(amount),0) into v_allocated from public.accounting_customer_payment_allocations where company_id=new.company_id and payment_id=new.id;
  else
   select coalesce(sum(amount),0) into v_allocated from public.accounting_vendor_payment_allocations where company_id=new.company_id and payment_id=new.id;
  end if;
  if v_allocated>new.amount then raise exception 'Allocated amount exceeds payment amount'; end if;
 end if;
 return new;
end $$;
drop trigger if exists accounting_customer_payment_state_guard on public.accounting_customer_payments;
create trigger accounting_customer_payment_state_guard before update on public.accounting_customer_payments
for each row execute function private.accounting_guard_payment_state();
drop trigger if exists accounting_vendor_payment_state_guard on public.accounting_vendor_payments;
create trigger accounting_vendor_payment_state_guard before update on public.accounting_vendor_payments
for each row execute function private.accounting_guard_payment_state();

-- Posted inventory movement is append-only; corrections must use compensating movements.
create or replace function private.accounting_guard_inventory_movement()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 if tg_op<>'INSERT' then raise exception 'Inventory movements are immutable; create a compensating movement'; end if;
 if new.source_module is not null and new.source_record_id is not null and exists(
   select 1 from public.accounting_inventory_movements m where m.company_id=new.company_id and m.source_module=new.source_module and m.source_record_id=new.source_record_id and m.product_id=new.product_id and m.location_id=new.location_id
 ) then raise exception 'Duplicate inventory source movement'; end if;
 return new;
end $$;
drop trigger if exists accounting_inventory_movement_immutable on public.accounting_inventory_movements;
create trigger accounting_inventory_movement_immutable before insert or update or delete on public.accounting_inventory_movements
for each row execute function private.accounting_guard_inventory_movement();

-- Protect accounting audit history against direct mutation.
create or replace function private.accounting_reject_audit_mutation()
returns trigger language plpgsql set search_path=pg_catalog,public as $$
begin raise exception 'Accounting audit records are append-only'; end $$;
drop trigger if exists accounting_audit_append_only on public.accounting_audit_log;
create trigger accounting_audit_append_only before update or delete on public.accounting_audit_log
for each row execute function private.accounting_reject_audit_mutation();
;
