
-- Invoice line location belongs to the same tenant as its parent invoice.
create or replace function private.accounting_guard_invoice_line_location()
returns trigger language plpgsql security definer set search_path=''
as $$
declare v_company uuid;
begin
 if new.inventory_location_id is not null then
  select company_id into v_company from public.invoices where id=new.invoice_id;
  if v_company is null or not exists(
    select 1 from public.accounting_inventory_locations l
    where l.id=new.inventory_location_id and l.company_id=v_company and l.is_active
  ) then raise exception 'Inventory location must be active and belong to the invoice company'; end if;
 end if;
 return new;
end;
$$;
drop trigger if exists trg_accounting_guard_invoice_line_location on public.invoice_lines;
create trigger trg_accounting_guard_invoice_line_location
before insert or update of invoice_id,inventory_location_id on public.invoice_lines
for each row execute function private.accounting_guard_invoice_line_location();
revoke all on function private.accounting_guard_invoice_line_location() from public,anon,authenticated;

do $$
begin
 if not exists(select 1 from pg_constraint where conname='accounting_vendor_bill_lines_company_inventory_location_fk') then
  alter table public.accounting_vendor_bill_lines
   add constraint accounting_vendor_bill_lines_company_inventory_location_fk
   foreign key(company_id,inventory_location_id)
   references public.accounting_inventory_locations(company_id,id) on delete restrict;
 end if;
end $$;

create or replace function public.accounting_process_invoice(p_company_id uuid,p_invoice_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_invoice public.invoices%rowtype; v_control public.accounting_control_accounts%rowtype;
 v_period public.accounting_periods%rowtype; v_currency text; v_lines jsonb; v_journal uuid;
 v_is_credit boolean; v_cost numeric; v_product record; v_avg numeric; v_stock numeric; v_has_goods boolean;
begin
 if auth.uid() is null and coalesce(auth.jwt()->>'role','')='service_role' then
  v_uid:=null;
 else
  v_uid:=private.accounting_assert_access(p_company_id,false);
 end if;
 select * into v_invoice from public.invoices where company_id=p_company_id and id=p_invoice_id for update;
 if not found then raise exception 'Invoice not found'; end if;
 if v_invoice.status::text not in ('Signed','Confirmed')
  or not (v_invoice.submission_status::text='signed' or v_invoice.nrs_signed_at is not null or v_invoice.csid is not null) then
  raise exception 'Only NRS-signed invoices with compliance evidence can be posted';
 end if;
 select id into v_journal from public.accounting_journal_entries where company_id=p_company_id and source_module='invoice' and source_record_id=p_invoice_id;
 if v_journal is not null then
  update public.accounting_invoice_posting_queue set status='posted',journal_id=v_journal,processed_at=now(),updated_at=now()
  where company_id=p_company_id and invoice_id=p_invoice_id;
  return v_journal;
 end if;
 select base_currency into v_currency from public.accounting_settings where company_id=p_company_id;
 v_currency:=coalesce(v_currency,'NGN');
 if upper(v_invoice.currency)<>v_currency then raise exception 'Invoice currency must match company base currency (%)',v_currency; end if;
 if v_invoice.total<=0 or v_invoice.subtotal<0 or v_invoice.tax<0 or abs(v_invoice.total-(v_invoice.subtotal+v_invoice.tax))>0.02 then
  raise exception 'Invoice totals are invalid';
 end if;
 select * into v_period from public.accounting_periods where company_id=p_company_id and v_invoice.issue_date between starts_on and ends_on and status='open'
  order by starts_on limit 1 for share;
 if not found then raise exception 'No open accounting period contains invoice issue date'; end if;
 select * into v_control from public.accounting_control_accounts where company_id=p_company_id;
 if not found or v_control.accounts_receivable_id is null or v_control.sales_revenue_id is null then
  raise exception 'Configure Accounts Receivable and Sales Revenue control accounts before invoice posting';
 end if;
 if v_invoice.tax>0 and v_control.output_vat_id is null then raise exception 'Configure Output VAT before posting taxable invoices'; end if;
 v_is_credit:=v_invoice.invoice_type='380';
 v_lines:=jsonb_build_array(
  jsonb_build_object('account_id',case when v_is_credit then v_control.sales_revenue_id else v_control.accounts_receivable_id end,
   'debit',case when v_is_credit then v_invoice.subtotal else v_invoice.total end,'credit',0,'description','Invoice '||v_invoice.number),
  jsonb_build_object('account_id',case when v_is_credit then v_control.accounts_receivable_id else v_control.sales_revenue_id end,
   'debit',0,'credit',case when v_is_credit then v_invoice.total else v_invoice.subtotal end,'description','Invoice '||v_invoice.number)
 );
 if v_invoice.tax>0 then
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_control.output_vat_id,
   'debit',case when v_is_credit then v_invoice.tax else 0 end,
   'credit',case when v_is_credit then 0 else v_invoice.tax end,'description','Output VAT - '||v_invoice.number));
 end if;
 select exists(select 1 from public.invoice_lines l join public.products p on p.company_id=p_company_id and p.id=l.product_id
  where l.invoice_id=p_invoice_id and p.item_type='goods') into v_has_goods;
 if v_has_goods then
  if v_control.inventory_asset_id is null or v_control.cost_of_goods_sold_id is null then raise exception 'Configure Inventory Asset and Cost of Goods Sold before posting goods invoices'; end if;
  if not v_is_credit then
   for v_product in
    select l.product_id,coalesce(l.inventory_location_id,
      (select il.id from public.accounting_inventory_locations il where il.company_id=p_company_id and il.is_active and il.is_default limit 1),
      (select min(il.id) from public.accounting_inventory_locations il where il.company_id=p_company_id and il.is_active having count(*)=1)) location_id,
      sum(l.qty)::numeric(20,4) qty
    from public.invoice_lines l join public.products p on p.company_id=p_company_id and p.id=l.product_id and p.item_type='goods'
    where l.invoice_id=p_invoice_id and l.product_id is not null group by l.product_id,l.inventory_location_id
   loop
    if v_product.location_id is null then raise exception 'An active default inventory location is required for goods invoice %',v_invoice.number; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||v_product.product_id::text||':'||v_product.location_id::text,0));
    select coalesce(sum(quantity_in-quantity_out),0),coalesce(sum(quantity_in*unit_cost)-sum(quantity_out*unit_cost),0)
     into v_stock,v_cost from public.accounting_inventory_movements
     where company_id=p_company_id and product_id=v_product.product_id and location_id=v_product.location_id and movement_date<=v_invoice.issue_date;
    if v_stock<v_product.qty or v_stock<=0 then raise exception 'Insufficient stock for product % at location %',v_product.product_id,v_product.location_id; end if;
    v_avg:=v_cost/v_stock;
    if v_avg<0 then raise exception 'Invalid weighted-average cost'; end if;
    insert into public.accounting_inventory_movements(company_id,product_id,location_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_module,source_record_id,reference,created_by)
    values(p_company_id,v_product.product_id,v_product.location_id,v_invoice.issue_date,'sale_issue',0,v_product.qty,round(v_avg,4),'invoice',p_invoice_id,v_invoice.number,v_uid);
    v_lines:=v_lines||jsonb_build_array(
     jsonb_build_object('account_id',v_control.cost_of_goods_sold_id,'debit',round(v_avg*v_product.qty,4),'credit',0,'description','COGS - '||v_invoice.number),
     jsonb_build_object('account_id',v_control.inventory_asset_id,'debit',0,'credit',round(v_avg*v_product.qty,4),'description','Inventory issued - '||v_invoice.number));
   end loop;
  end if;
 end if;
 v_journal:=private.accounting_create_posted_journal(p_company_id,v_invoice.issue_date,v_period.id,
  'Invoice posting: '||v_invoice.number,v_currency,v_lines,'invoice',p_invoice_id,v_uid,false);
 update public.accounting_invoice_posting_queue set status='posted',journal_id=v_journal,processed_at=now(),last_error=null,updated_at=now()
  where company_id=p_company_id and invoice_id=p_invoice_id;
 perform private.accounting_audit(p_company_id,v_uid,'invoice.posted_to_ledger','invoice',p_invoice_id,jsonb_build_object('journal_id',v_journal,'invoice_number',v_invoice.number));
 return v_journal;
exception when others then
 update public.accounting_invoice_posting_queue set status='failed',attempts=attempts+1,last_error=left(sqlerrm,1000),updated_at=now()
  where company_id=p_company_id and invoice_id=p_invoice_id;
 raise;
end;
$$;
revoke all on function public.accounting_process_invoice(uuid,uuid) from public,anon;
grant execute on function public.accounting_process_invoice(uuid,uuid) to authenticated,service_role;

create or replace function public.accounting_process_pending_invoice_postings(p_company_id uuid,p_limit integer default 25)
returns table(invoice_id uuid,status text,journal_id uuid,error text)
language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_row record; v_journal uuid;
begin
 if auth.uid() is null and coalesce(auth.jwt()->>'role','')='service_role' then v_uid:=null;
 else v_uid:=private.accounting_assert_access(p_company_id,false); end if;
 if p_limit<1 or p_limit>100 then raise exception 'Batch size must be between 1 and 100'; end if;
 for v_row in select q.invoice_id from public.accounting_invoice_posting_queue q
  where q.company_id=p_company_id and q.status in ('queued','failed') order by q.queued_at limit p_limit for update skip locked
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
revoke all on function public.accounting_process_pending_invoice_postings(uuid,integer) from public,anon;
grant execute on function public.accounting_process_pending_invoice_postings(uuid,integer) to authenticated,service_role;
;
