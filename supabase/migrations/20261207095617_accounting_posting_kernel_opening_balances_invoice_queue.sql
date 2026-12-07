
-- TS-Flow accounting completion: posting kernel, opening balances, invoice posting queue.
create schema if not exists private;

alter table public.accounting_inventory_locations
  add column if not exists is_default boolean not null default false;

alter table public.invoice_lines
  add column if not exists inventory_location_id uuid;

alter table public.accounting_vendor_bill_lines
  add column if not exists inventory_location_id uuid;

do $$
begin
  if not exists (select 1 from pg_constraint where conname='invoice_lines_inventory_location_fk') then
    alter table public.invoice_lines
      add constraint invoice_lines_inventory_location_fk
      foreign key (inventory_location_id) references public.accounting_inventory_locations(id) on delete restrict;
  end if;
  if not exists (select 1 from pg_constraint where conname='accounting_vendor_bill_lines_inventory_location_fk') then
    alter table public.accounting_vendor_bill_lines
      add constraint accounting_vendor_bill_lines_inventory_location_fk
      foreign key (inventory_location_id) references public.accounting_inventory_locations(id) on delete restrict;
  end if;
end $$;

create unique index if not exists accounting_inventory_one_default_location_per_company
  on public.accounting_inventory_locations(company_id) where is_default and is_active;

create unique index if not exists accounting_journal_source_idempotency
  on public.accounting_journal_entries(company_id, source_module, source_record_id)
  where source_module is not null and source_record_id is not null;

create unique index if not exists accounting_inventory_source_idempotency
  on public.accounting_inventory_movements(company_id, source_module, source_record_id, product_id, location_id)
  where source_module is not null and source_record_id is not null;

create table if not exists public.accounting_invoice_posting_queue (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  invoice_id uuid not null,
  status text not null default 'queued' check (status in ('queued','processing','posted','failed','skipped')),
  attempts integer not null default 0 check (attempts >= 0),
  last_error text,
  journal_id uuid,
  queued_at timestamptz not null default now(),
  processed_at timestamptz,
  updated_at timestamptz not null default now(),
  unique(company_id, invoice_id),
  foreign key(company_id, invoice_id) references public.invoices(company_id,id) on delete restrict,
  foreign key(company_id, journal_id) references public.accounting_journal_entries(company_id,id) on delete restrict
);
alter table public.accounting_invoice_posting_queue enable row level security;
drop policy if exists accounting_invoice_posting_queue_finance_read on public.accounting_invoice_posting_queue;
create policy accounting_invoice_posting_queue_finance_read
on public.accounting_invoice_posting_queue for select to authenticated
using (
  public.is_company_member((select auth.uid()), company_id)
  and (public.has_role((select auth.uid()), 'company_admin'::public.app_role, company_id)
    or public.has_role((select auth.uid()), 'finance_officer'::public.app_role, company_id))
);
grant select on public.accounting_invoice_posting_queue to authenticated;

create or replace function private.accounting_create_posted_journal(
  p_company_id uuid,
  p_journal_date date,
  p_period_id uuid,
  p_description text,
  p_currency text,
  p_lines jsonb,
  p_source_module text,
  p_source_record_id uuid,
  p_actor uuid,
  p_allow_closed_period boolean default false
) returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period public.accounting_periods%rowtype;
  v_id uuid;
  v_number text;
  v_debit numeric(20,4);
  v_credit numeric(20,4);
  v_count integer;
begin
  if p_source_module is null or length(trim(p_source_module))=0 or p_source_record_id is null then
    raise exception 'A source module and source record are required' using errcode='22023';
  end if;
  if p_allow_closed_period and p_source_module <> 'fiscal_year_close' then
    raise exception 'Closed-period posting is reserved for fiscal year closing' using errcode='42501';
  end if;
  select * into v_period
  from public.accounting_periods
  where company_id=p_company_id and id=p_period_id
  for share;
  if not found or p_journal_date not between v_period.starts_on and v_period.ends_on
     or (not p_allow_closed_period and v_period.status <> 'open')
     or (p_allow_closed_period and v_period.status not in ('open','closed')) then
    raise exception 'Journal date must fall within an eligible accounting period' using errcode='22023';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<2 or jsonb_array_length(p_lines)>500 then
    raise exception 'A posted journal requires between 2 and 500 lines' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
    where x.account_id is null or coalesce(x.debit,0)<0 or coalesce(x.credit,0)<0
      or (coalesce(x.debit,0)=0 and coalesce(x.credit,0)=0)
      or (coalesce(x.debit,0)>0 and coalesce(x.credit,0)>0)
  ) then
    raise exception 'Each journal line must have one positive debit or credit' using errcode='22023';
  end if;
  if exists (
    select 1
    from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
    left join public.accounting_chart_of_accounts a
      on a.company_id=p_company_id and a.id=x.account_id
    where a.id is null or not a.is_active
  ) then
    raise exception 'Journal contains an inactive or foreign-company account' using errcode='22023';
  end if;
  select count(*)::integer, sum(coalesce(x.debit,0)), sum(coalesce(x.credit,0))
    into v_count,v_debit,v_credit
  from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric);
  if v_count<2 or v_debit<=0 or v_debit<>v_credit then
    raise exception 'Journal is not balanced' using errcode='23514';
  end if;
  select id into v_id from public.accounting_journal_entries
   where company_id=p_company_id and source_module=p_source_module and source_record_id=p_source_record_id;
  if v_id is not null then return v_id; end if;

  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_journal_date::text,0));
  select id into v_id from public.accounting_journal_entries
   where company_id=p_company_id and source_module=p_source_module and source_record_id=p_source_record_id;
  if v_id is not null then return v_id; end if;

  v_number := 'JE-'||to_char(p_journal_date,'YYYYMMDD')||'-'||lpad((
    select (count(*)+1)::text from public.accounting_journal_entries
    where company_id=p_company_id and journal_number like 'JE-'||to_char(p_journal_date,'YYYYMMDD')||'-%'
  ),5,'0');

  insert into public.accounting_journal_entries(
    company_id,journal_number,journal_date,period_id,description,reference,currency,status,
    source_module,source_record_id,created_by
  ) values (
    p_company_id,v_number,p_journal_date,p_period_id,left(trim(p_description),2000),
    p_source_module||':'||p_source_record_id::text,upper(p_currency),'draft',
    p_source_module,p_source_record_id,p_actor
  ) returning id into v_id;

  insert into public.accounting_journal_lines(
    company_id,journal_entry_id,line_number,account_id,description,debit,credit
  )
  select p_company_id,v_id,e.ordinality::integer,e.value->>'account_id',
         nullif(e.value->>'description',''),
         coalesce((e.value->>'debit')::numeric,0),
         coalesce((e.value->>'credit')::numeric,0)
  from jsonb_array_elements(p_lines) with ordinality as e(value,ordinality);

  update public.accounting_journal_entries
  set status='posted',submitted_by=p_actor,submitted_at=now(),
      approved_by=p_actor,approved_at=now(),posted_by=p_actor,posted_at=now(),updated_at=now()
  where id=v_id and company_id=p_company_id;

  perform private.accounting_audit(
    p_company_id,p_actor,'journal.auto_posted','journal',v_id,
    jsonb_build_object('source_module',p_source_module,'source_record_id',p_source_record_id,
                       'debits',v_debit,'credits',v_credit,'line_count',v_count)
  );
  return v_id;
end;
$$;
revoke all on function private.accounting_create_posted_journal(uuid,date,uuid,text,text,jsonb,text,uuid,uuid,boolean) from public, anon, authenticated;

create or replace function public.accounting_create_opening_balance(
  p_company_id uuid,p_effective_date date,p_currency text,p_description text,p_lines jsonb
) returns uuid
language plpgsql security definer set search_path=''
as $$
declare
  v_uid uuid;
  v_id uuid;
  v_currency text;
  v_places smallint;
  v_debit numeric;
  v_credit numeric;
begin
  v_uid:=private.accounting_assert_access(p_company_id,false);
  select base_currency,decimal_places into v_currency,v_places
    from public.accounting_settings where company_id=p_company_id;
  v_currency:=coalesce(v_currency,'NGN');
  v_places:=coalesce(v_places,2);
  if upper(coalesce(p_currency,v_currency))<>v_currency then
    raise exception 'Opening balances must use the company base currency (%)',v_currency using errcode='22023';
  end if;
  if p_effective_date is null or length(trim(coalesce(p_description,'')))<3 then
    raise exception 'Effective date and a meaningful description are required' using errcode='22023';
  end if;
  if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<2 or jsonb_array_length(p_lines)>500 then
    raise exception 'Opening balance requires between 2 and 500 lines' using errcode='22023';
  end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric,description text)
    where x.account_id is null or coalesce(x.debit,0)<0 or coalesce(x.credit,0)<0
      or (coalesce(x.debit,0)=0 and coalesce(x.credit,0)=0)
      or (coalesce(x.debit,0)>0 and coalesce(x.credit,0)>0)
      or round(coalesce(x.debit,0),v_places)<>coalesce(x.debit,0)
      or round(coalesce(x.credit,0),v_places)<>coalesce(x.credit,0)
  ) then raise exception 'Opening balance lines contain invalid amounts' using errcode='22023'; end if;
  if exists (
    select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
    left join public.accounting_chart_of_accounts a on a.company_id=p_company_id and a.id=x.account_id
    where a.id is null or not a.is_active
  ) then raise exception 'Opening balance contains an inactive or foreign-company account' using errcode='22023'; end if;
  select sum(coalesce(debit,0)),sum(coalesce(credit,0)) into v_debit,v_credit
    from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric,description text);
  if v_debit<=0 or v_debit<>v_credit then raise exception 'Opening balances must balance before submission' using errcode='23514'; end if;

  insert into public.accounting_opening_balances(company_id,effective_date,currency,status,description,created_by)
  values(p_company_id,p_effective_date,v_currency,'draft',trim(p_description),v_uid)
  returning id into v_id;

  insert into public.accounting_opening_balance_lines(company_id,opening_balance_id,account_id,debit,credit,description)
  select p_company_id,v_id,x.account_id,coalesce(x.debit,0),coalesce(x.credit,0),nullif(x.description,'')
  from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric,description text);

  perform private.accounting_audit(p_company_id,v_uid,'opening_balance.created','opening_balance',v_id,
    jsonb_build_object('line_count',jsonb_array_length(p_lines),'debit',v_debit,'credit',v_credit));
  return v_id;
end;
$$;
revoke all on function public.accounting_create_opening_balance(uuid,date,text,text,jsonb) from public, anon;
grant execute on function public.accounting_create_opening_balance(uuid,date,text,text,jsonb) to authenticated;

create or replace function public.accounting_approve_opening_balance(p_company_id uuid,p_opening_balance_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_ob public.accounting_opening_balances%rowtype; v_require boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_ob from public.accounting_opening_balances
  where company_id=p_company_id and id=p_opening_balance_id for update;
 if not found or v_ob.status<>'draft' then raise exception 'Only draft opening balances can be approved'; end if;
 select coalesce(require_separate_approver,false) into v_require from public.accounting_settings where company_id=p_company_id;
 if coalesce(v_require,false) and v_ob.created_by=v_uid then
   raise exception 'A different authorized user must approve this opening balance';
 end if;
 update public.accounting_opening_balances set status='approved',approved_by=v_uid where id=p_opening_balance_id;
 perform private.accounting_audit(p_company_id,v_uid,'opening_balance.approved','opening_balance',p_opening_balance_id,'{}'::jsonb);
end;
$$;
revoke all on function public.accounting_approve_opening_balance(uuid,uuid) from public, anon;
grant execute on function public.accounting_approve_opening_balance(uuid,uuid) to authenticated;

create or replace function public.accounting_post_opening_balance(p_company_id uuid,p_opening_balance_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_ob public.accounting_opening_balances%rowtype; v_period public.accounting_periods%rowtype;
 v_lines jsonb; v_journal uuid; v_debit numeric; v_credit numeric; v_require boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_ob from public.accounting_opening_balances
  where company_id=p_company_id and id=p_opening_balance_id for update;
 if not found or v_ob.status<>'approved' then raise exception 'Only approved opening balances can be posted'; end if;
 select coalesce(require_separate_approver,false) into v_require from public.accounting_settings where company_id=p_company_id;
 if coalesce(v_require,false) and v_ob.approved_by=v_uid then
   raise exception 'A different authorized user must post this opening balance';
 end if;
 select * into v_period from public.accounting_periods
  where company_id=p_company_id and v_ob.effective_date between starts_on and ends_on and status='open'
  order by starts_on limit 1 for share;
 if not found then raise exception 'An open accounting period must contain the opening balance date'; end if;
 select jsonb_agg(jsonb_build_object('account_id',account_id,'debit',debit,'credit',credit,'description',description) order by id),
        sum(debit),sum(credit)
 into v_lines,v_debit,v_credit
 from public.accounting_opening_balance_lines
 where company_id=p_company_id and opening_balance_id=p_opening_balance_id;
 if jsonb_array_length(coalesce(v_lines,'[]'::jsonb))<2 or v_debit<=0 or v_debit<>v_credit then
   raise exception 'Opening balance lines are missing or unbalanced';
 end if;
 v_journal:=private.accounting_create_posted_journal(
   p_company_id,v_ob.effective_date,v_period.id,'Opening balances: '||v_ob.description,
   v_ob.currency,v_lines,'opening_balance',v_ob.id,v_uid,false
 );
 update public.accounting_opening_balances
 set status='posted',journal_id=v_journal,posted_at=now()
 where id=p_opening_balance_id and company_id=p_company_id;
 perform private.accounting_audit(p_company_id,v_uid,'opening_balance.posted','opening_balance',p_opening_balance_id,
   jsonb_build_object('journal_id',v_journal));
 return v_journal;
end;
$$;
revoke all on function public.accounting_post_opening_balance(uuid,uuid) from public, anon;
grant execute on function public.accounting_post_opening_balance(uuid,uuid) to authenticated;

create or replace function private.accounting_enqueue_signed_invoice()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if new.status::text in ('Signed','Confirmed')
   and (new.submission_status::text='signed' or new.nrs_signed_at is not null or new.irn is not null or new.csid is not null) then
   insert into public.accounting_invoice_posting_queue(company_id,invoice_id,status)
   values(new.company_id,new.id,'queued')
   on conflict(company_id,invoice_id) do update
     set status=case when public.accounting_invoice_posting_queue.status='failed' then 'queued'
                     else public.accounting_invoice_posting_queue.status end,
         last_error=case when public.accounting_invoice_posting_queue.status='failed' then null
                         else public.accounting_invoice_posting_queue.last_error end,
         updated_at=now();
 end if;
 return new;
end;
$$;
drop trigger if exists trg_accounting_enqueue_signed_invoice on public.invoices;
create trigger trg_accounting_enqueue_signed_invoice
after insert or update of status,submission_status,nrs_signed_at,irn,csid
on public.invoices for each row execute function private.accounting_enqueue_signed_invoice();
revoke all on function private.accounting_enqueue_signed_invoice() from public, anon, authenticated;

create or replace function public.accounting_enqueue_historical_signed_invoices(p_company_id uuid)
returns integer language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_count integer;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 insert into public.accounting_invoice_posting_queue(company_id,invoice_id,status)
 select i.company_id,i.id,'queued'
 from public.invoices i
 where i.company_id=p_company_id and i.status::text in ('Signed','Confirmed')
   and (i.submission_status::text='signed' or i.nrs_signed_at is not null or i.irn is not null or i.csid is not null)
 on conflict(company_id,invoice_id) do nothing;
 get diagnostics v_count=row_count;
 perform private.accounting_audit(p_company_id,v_uid,'invoice_posting.backfill_enqueued','invoice',null,
   jsonb_build_object('queued_count',v_count));
 return v_count;
end;
$$;
revoke all on function public.accounting_enqueue_historical_signed_invoices(uuid) from public, anon;
grant execute on function public.accounting_enqueue_historical_signed_invoices(uuid) to authenticated;

create or replace function public.accounting_process_invoice(p_company_id uuid,p_invoice_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_invoice public.invoices%rowtype; v_control public.accounting_control_accounts%rowtype;
 v_period public.accounting_periods%rowtype; v_currency text; v_ar numeric; v_rev numeric; v_vat numeric;
 v_lines jsonb; v_journal uuid; v_is_credit boolean; v_cost numeric; v_qty numeric;
 v_product record; v_location uuid; v_avg numeric; v_stock numeric; v_inventory_lines jsonb;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_invoice from public.invoices
  where company_id=p_company_id and id=p_invoice_id for update;
 if not found then raise exception 'Invoice not found'; end if;
 if v_invoice.status::text not in ('Signed','Confirmed')
   or not (v_invoice.submission_status::text='signed' or v_invoice.nrs_signed_at is not null or v_invoice.irn is not null or v_invoice.csid is not null) then
   raise exception 'Only NRS-signed invoices with compliance evidence can be posted';
 end if;
 select id into v_journal from public.accounting_journal_entries
  where company_id=p_company_id and source_module='invoice' and source_record_id=p_invoice_id;
 if v_journal is not null then
   update public.accounting_invoice_posting_queue set status='posted',journal_id=v_journal,processed_at=now(),updated_at=now()
   where company_id=p_company_id and invoice_id=p_invoice_id;
   return v_journal;
 end if;
 select base_currency into v_currency from public.accounting_settings where company_id=p_company_id;
 v_currency:=coalesce(v_currency,'NGN');
 if upper(v_invoice.currency)<>v_currency then raise exception 'Invoice currency must match company base currency (%)',v_currency; end if;
 if v_invoice.total<=0 or v_invoice.subtotal<0 or v_invoice.tax<0
   or abs(v_invoice.total-(v_invoice.subtotal+v_invoice.tax))>0.02 then
   raise exception 'Invoice totals are invalid; accounting posting stopped';
 end if;
 select * into v_period from public.accounting_periods
  where company_id=p_company_id and v_invoice.issue_date between starts_on and ends_on and status='open'
  order by starts_on limit 1 for share;
 if not found then raise exception 'No open accounting period contains the invoice issue date'; end if;
 select * into v_control from public.accounting_control_accounts where company_id=p_company_id;
 if not found or v_control.accounts_receivable_id is null or v_control.sales_revenue_id is null then
   raise exception 'Configure Accounts Receivable and Sales Revenue control accounts before posting invoices';
 end if;
 if v_invoice.tax>0 and v_control.output_vat_id is null then
   raise exception 'Configure the Output VAT control account before posting taxable invoices';
 end if;
 v_is_credit:=v_invoice.invoice_type in ('380','credit_note');
 v_lines:=jsonb_build_array(
   jsonb_build_object('account_id',case when v_is_credit then v_control.sales_revenue_id else v_control.accounts_receivable_id end,
     'debit',case when v_is_credit then v_invoice.subtotal else v_invoice.total end,
     'credit',0,'description','Invoice '||v_invoice.number),
   jsonb_build_object('account_id',case when v_is_credit then v_control.accounts_receivable_id else v_control.sales_revenue_id end,
     'debit',0,'credit',case when v_is_credit then v_invoice.total else v_invoice.subtotal end,
     'description','Invoice '||v_invoice.number)
 );
 if v_invoice.tax>0 then
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object(
     'account_id',v_control.output_vat_id,
     'debit',case when v_is_credit then v_invoice.tax else 0 end,
     'credit',case when v_is_credit then 0 else v_invoice.tax end,
     'description','Output VAT - '||v_invoice.number
   ));
 end if;

 -- Stock issue uses the perpetual weighted-average cost for each product/location.
 if not v_is_credit and v_control.inventory_asset_id is not null and v_control.cost_of_goods_sold_id is not null then
   for v_product in
     select l.product_id,
            coalesce(l.inventory_location_id,
              (select il.id from public.accounting_inventory_locations il
               where il.company_id=p_company_id and il.is_active and il.is_default limit 1),
              (select min(il.id) from public.accounting_inventory_locations il
               where il.company_id=p_company_id and il.is_active
               having count(*)=1)
            ) as location_id,
            sum(l.qty)::numeric(20,4) as qty
     from public.invoice_lines l
     join public.products p on p.company_id=p_company_id and p.id=l.product_id and p.item_type='goods'
     where l.invoice_id=p_invoice_id and l.product_id is not null
     group by l.product_id,l.inventory_location_id
   loop
     if v_product.location_id is null then
       raise exception 'A default inventory location is required before posting goods invoice %',v_invoice.number;
     end if;
     perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||v_product.product_id::text||':'||v_product.location_id::text,0));
     select coalesce(sum(quantity_in-quantity_out),0),
            coalesce(sum(quantity_in*unit_cost)-sum(quantity_out*unit_cost),0)
       into v_stock,v_cost
     from public.accounting_inventory_movements
     where company_id=p_company_id and product_id=v_product.product_id and location_id=v_product.location_id
       and movement_date<=v_invoice.issue_date;
     if v_stock<v_product.qty or v_stock<=0 then
       raise exception 'Insufficient inventory for product % at selected location',v_product.product_id;
     end if;
     v_avg:=v_cost/v_stock;
     if v_avg<0 then raise exception 'Inventory weighted-average cost is invalid'; end if;
     insert into public.accounting_inventory_movements(
       company_id,product_id,location_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,
       source_module,source_record_id,reference,created_by
     ) values (
       p_company_id,v_product.product_id,v_product.location_id,v_invoice.issue_date,'sale_issue',0,
       v_product.qty,round(v_avg,4),'invoice',p_invoice_id,v_invoice.number,v_uid
     );
     v_lines:=v_lines||jsonb_build_array(
       jsonb_build_object('account_id',v_control.cost_of_goods_sold_id,'debit',round(v_avg*v_product.qty,4),'credit',0,'description','COGS - '||v_invoice.number),
       jsonb_build_object('account_id',v_control.inventory_asset_id,'debit',0,'credit',round(v_avg*v_product.qty,4),'description','Inventory issued - '||v_invoice.number)
     );
   end loop;
 end if;

 v_journal:=private.accounting_create_posted_journal(
   p_company_id,v_invoice.issue_date,v_period.id,'Invoice posting: '||v_invoice.number,
   v_currency,v_lines,'invoice',p_invoice_id,v_uid,false
 );
 update public.accounting_invoice_posting_queue
 set status='posted',journal_id=v_journal,processed_at=now(),last_error=null,updated_at=now()
 where company_id=p_company_id and invoice_id=p_invoice_id;
 perform private.accounting_audit(p_company_id,v_uid,'invoice.posted_to_ledger','invoice',p_invoice_id,
   jsonb_build_object('journal_id',v_journal,'invoice_number',v_invoice.number));
 return v_journal;
exception when others then
  update public.accounting_invoice_posting_queue
   set status='failed',attempts=attempts+1,last_error=left(sqlerrm,1000),updated_at=now()
   where company_id=p_company_id and invoice_id=p_invoice_id;
  raise;
end;
$$;
revoke all on function public.accounting_process_invoice(uuid,uuid) from public, anon;
grant execute on function public.accounting_process_invoice(uuid,uuid) to authenticated;

create or replace function public.accounting_process_pending_invoice_postings(p_company_id uuid,p_limit integer default 25)
returns table(invoice_id uuid,status text,journal_id uuid,error text)
language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_row record; v_journal uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if p_limit<1 or p_limit>100 then raise exception 'Batch size must be between 1 and 100'; end if;
 for v_row in
   select q.invoice_id from public.accounting_invoice_posting_queue q
   where q.company_id=p_company_id and q.status in ('queued','failed')
   order by q.queued_at limit p_limit for update skip locked
 loop
   begin
     v_journal:=public.accounting_process_invoice(p_company_id,v_row.invoice_id);
     invoice_id:=v_row.invoice_id; status:='posted'; journal_id:=v_journal; error:=null; return next;
   exception when others then
     invoice_id:=v_row.invoice_id; status:='failed'; journal_id:=null; error:=sqlerrm; return next;
   end;
 end loop;
end;
$$;
revoke all on function public.accounting_process_pending_invoice_postings(uuid,integer) from public, anon;
grant execute on function public.accounting_process_pending_invoice_postings(uuid,integer) to authenticated;

-- Do not automatically post historical signed invoices. Enqueue them explicitly after accounts and periods are configured.
;
