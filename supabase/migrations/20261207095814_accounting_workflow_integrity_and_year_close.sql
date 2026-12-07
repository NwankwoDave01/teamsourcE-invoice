
-- Tighten posting edge cases discovered during operational workflow review.

-- Historical inventory postings must be chronological. This keeps the perpetual weighted-average
-- valuation deterministic and prevents inserting a receipt after later issues to rewrite past costs.
create or replace function private.accounting_guard_inventory_movement()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if tg_op<>'INSERT' then raise exception 'Inventory movements are immutable; create a compensating movement'; end if;
 if not exists(select 1 from public.products p where p.company_id=new.company_id and p.id=new.product_id and p.item_type='goods') then
  raise exception 'Inventory movements require a goods product in the same company';
 end if;
 if exists(
   select 1 from public.accounting_inventory_movements m
   where m.company_id=new.company_id and m.product_id=new.product_id and m.location_id=new.location_id
     and m.movement_date>new.movement_date
 ) then
  raise exception 'Backdated stock movements are not permitted; use the latest movement date or a controlled stock adjustment';
 end if;
 if new.source_module is not null and new.source_record_id is not null and exists(
   select 1 from public.accounting_inventory_movements m
   where m.company_id=new.company_id and m.source_module=new.source_module
     and m.source_record_id=new.source_record_id and m.product_id=new.product_id and m.location_id=new.location_id
 ) then raise exception 'Duplicate inventory source movement'; end if;
 return new;
end;
$$;

-- Signed invoice posting must be supported by an actual NRS signed state/evidence.
create or replace function private.accounting_enqueue_signed_invoice()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 if new.status::text in ('Signed','Confirmed')
   and (new.submission_status::text='signed' or new.nrs_signed_at is not null or new.csid is not null) then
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
   and (i.submission_status::text='signed' or i.nrs_signed_at is not null or i.csid is not null)
 on conflict(company_id,invoice_id) do nothing;
 get diagnostics v_count=row_count;
 perform private.accounting_audit(p_company_id,v_uid,'invoice_posting.backfill_enqueued','invoice',null,
   jsonb_build_object('queued_count',v_count));
 return v_count;
end;
$$;

create or replace function public.accounting_process_invoice(p_company_id uuid,p_invoice_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_invoice public.invoices%rowtype; v_control public.accounting_control_accounts%rowtype;
 v_period public.accounting_periods%rowtype; v_currency text; v_lines jsonb; v_journal uuid;
 v_is_credit boolean; v_cost numeric; v_product record; v_avg numeric; v_stock numeric;
 v_has_goods boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_invoice from public.invoices where company_id=p_company_id and id=p_invoice_id for update;
 if not found then raise exception 'Invoice not found'; end if;
 if v_invoice.status::text not in ('Signed','Confirmed')
   or not (v_invoice.submission_status::text='signed' or v_invoice.nrs_signed_at is not null or v_invoice.csid is not null) then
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
  or abs(v_invoice.total-(v_invoice.subtotal+v_invoice.tax))>0.02 then raise exception 'Invoice totals are invalid'; end if;
 select * into v_period from public.accounting_periods
 where company_id=p_company_id and v_invoice.issue_date between starts_on and ends_on and status='open'
 order by starts_on limit 1 for share;
 if not found then raise exception 'No open accounting period contains invoice issue date'; end if;
 select * into v_control from public.accounting_control_accounts where company_id=p_company_id;
 if not found or v_control.accounts_receivable_id is null or v_control.sales_revenue_id is null then
  raise exception 'Configure Accounts Receivable and Sales Revenue control accounts before invoice posting';
 end if;
 if v_invoice.tax>0 and v_control.output_vat_id is null then raise exception 'Configure Output VAT before posting taxable invoices'; end if;
 v_is_credit:=v_invoice.invoice_type='381';
 v_lines:=jsonb_build_array(
  jsonb_build_object('account_id',case when v_is_credit then v_control.sales_revenue_id else v_control.accounts_receivable_id end,
   'debit',case when v_is_credit then v_invoice.subtotal else v_invoice.total end,'credit',0,'description','Invoice '||v_invoice.number),
  jsonb_build_object('account_id',case when v_is_credit then v_control.accounts_receivable_id else v_control.sales_revenue_id end,
   'debit',0,'credit',case when v_is_credit then v_invoice.total else v_invoice.subtotal end,'description','Invoice '||v_invoice.number)
 );
 if v_invoice.tax>0 then
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_control.output_vat_id,
   'debit',case when v_is_credit then v_invoice.tax else 0 end,
   'credit',case when v_is_credit then 0 else v_invoice.tax end,
   'description','Output VAT - '||v_invoice.number));
 end if;

 select exists(select 1 from public.invoice_lines l join public.products p on p.company_id=p_company_id and p.id=l.product_id
   where l.invoice_id=p_invoice_id and p.item_type='goods') into v_has_goods;
 if v_has_goods then
  if v_control.inventory_asset_id is null or v_control.cost_of_goods_sold_id is null then
   raise exception 'Configure Inventory Asset and Cost of Goods Sold control accounts before posting goods invoices';
  end if;
  if not v_is_credit then
   for v_product in
    select l.product_id,
     coalesce(l.inventory_location_id,
       (select il.id from public.accounting_inventory_locations il where il.company_id=p_company_id and il.is_active and il.is_default limit 1),
       (select min(il.id) from public.accounting_inventory_locations il where il.company_id=p_company_id and il.is_active having count(*)=1)
     ) location_id,sum(l.qty)::numeric(20,4) qty
    from public.invoice_lines l join public.products p on p.company_id=p_company_id and p.id=l.product_id and p.item_type='goods'
    where l.invoice_id=p_invoice_id and l.product_id is not null
    group by l.product_id,l.inventory_location_id
   loop
    if v_product.location_id is null then raise exception 'An active default inventory location is required for goods invoice %',v_invoice.number; end if;
    perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||v_product.product_id::text||':'||v_product.location_id::text,0));
    select coalesce(sum(quantity_in-quantity_out),0),
      coalesce(sum(quantity_in*unit_cost)-sum(quantity_out*unit_cost),0)
    into v_stock,v_cost from public.accounting_inventory_movements
    where company_id=p_company_id and product_id=v_product.product_id and location_id=v_product.location_id
     and movement_date<=v_invoice.issue_date;
    if v_stock<v_product.qty or v_stock<=0 then raise exception 'Insufficient stock for product % at location %',v_product.product_id,v_product.location_id; end if;
    v_avg:=v_cost/v_stock;
    if v_avg<0 then raise exception 'Invalid weighted-average cost'; end if;
    insert into public.accounting_inventory_movements(company_id,product_id,location_id,movement_date,movement_type,
      quantity_in,quantity_out,unit_cost,source_module,source_record_id,reference,created_by)
    values(p_company_id,v_product.product_id,v_product.location_id,v_invoice.issue_date,'sale_issue',0,
      v_product.qty,round(v_avg,4),'invoice',p_invoice_id,v_invoice.number,v_uid);
    v_lines:=v_lines||jsonb_build_array(
     jsonb_build_object('account_id',v_control.cost_of_goods_sold_id,'debit',round(v_avg*v_product.qty,4),'credit',0,'description','COGS - '||v_invoice.number),
     jsonb_build_object('account_id',v_control.inventory_asset_id,'debit',0,'credit',round(v_avg*v_product.qty,4),'description','Inventory issued - '||v_invoice.number)
    );
   end loop;
  end if;
 end if;
 v_journal:=private.accounting_create_posted_journal(p_company_id,v_invoice.issue_date,v_period.id,
  'Invoice posting: '||v_invoice.number,v_currency,v_lines,'invoice',p_invoice_id,v_uid,false);
 update public.accounting_invoice_posting_queue set status='posted',journal_id=v_journal,processed_at=now(),last_error=null,updated_at=now()
 where company_id=p_company_id and invoice_id=p_invoice_id;
 perform private.accounting_audit(p_company_id,v_uid,'invoice.posted_to_ledger','invoice',p_invoice_id,
  jsonb_build_object('journal_id',v_journal,'invoice_number',v_invoice.number));
 return v_journal;
exception when others then
 update public.accounting_invoice_posting_queue set status='failed',attempts=attempts+1,last_error=left(sqlerrm,1000),updated_at=now()
 where company_id=p_company_id and invoice_id=p_invoice_id;
 raise;
end;
$$;

-- Vendor bill subtotal stores gross line value before discount (matching its discount_total constraint).
create or replace function public.accounting_create_vendor_bill(
 p_company_id uuid,p_vendor_id uuid,p_bill_number text,p_bill_date date,p_due_date date,
 p_currency text,p_lines jsonb,p_vendor_reference text default null,p_notes text default null
) returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_id uuid; v_currency text; v_places smallint;
 v_subtotal numeric(20,4):=0; v_tax numeric(20,4):=0; v_discount numeric(20,4):=0;
 v_line record; v_gross numeric(20,4); v_net numeric(20,4); v_tax_amount numeric(20,4);
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select base_currency,decimal_places into v_currency,v_places from public.accounting_settings where company_id=p_company_id;
 v_currency:=coalesce(v_currency,'NGN'); v_places:=coalesce(v_places,2);
 if upper(coalesce(p_currency,v_currency))<>v_currency then raise exception 'Bill currency must match company base currency (%)',v_currency; end if;
 if p_bill_date is null or p_due_date<p_bill_date or length(trim(coalesce(p_bill_number,'')))=0 then raise exception 'Bill number, date and valid due date are required'; end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>500 then raise exception 'A vendor bill requires 1 to 500 lines'; end if;
 if not exists(select 1 from public.accounting_vendors where company_id=p_company_id and id=p_vendor_id and is_active) then raise exception 'Active vendor not found'; end if;
 for v_line in select * from jsonb_to_recordset(p_lines) as x(product_id uuid,description text,quantity numeric,unit_cost numeric,discount_amount numeric,tax_rate numeric,tax_code text,expense_account_id uuid,inventory_item boolean,inventory_location_id uuid)
 loop
  if length(trim(coalesce(v_line.description,'')))=0 or coalesce(v_line.quantity,0)<=0 or coalesce(v_line.unit_cost,-1)<0
   or coalesce(v_line.discount_amount,0)<0 or coalesce(v_line.discount_amount,0)>v_line.quantity*v_line.unit_cost
   or coalesce(v_line.tax_rate,0)<0 or coalesce(v_line.tax_rate,0)>100 then raise exception 'Vendor bill contains invalid line values'; end if;
  if coalesce(v_line.inventory_item,false) then
   if v_line.product_id is null or v_line.inventory_location_id is null
    or not exists(select 1 from public.products p where p.company_id=p_company_id and p.id=v_line.product_id and p.item_type='goods')
    or not exists(select 1 from public.accounting_inventory_locations l where l.company_id=p_company_id and l.id=v_line.inventory_location_id and l.is_active) then
    raise exception 'Inventory bill lines require a goods product and active company location';
   end if;
  elsif v_line.expense_account_id is null or not exists(select 1 from public.accounting_chart_of_accounts a where a.company_id=p_company_id and a.id=v_line.expense_account_id and a.is_active and a.account_type='expense') then
   raise exception 'Non-inventory bill lines require an active expense account';
  end if;
  if v_line.tax_code is not null and not exists(select 1 from public.accounting_tax_codes t where t.company_id=p_company_id and t.code=v_line.tax_code and t.is_active and t.applies_to in ('purchases','both') and p_bill_date>=t.effective_from and (t.effective_to is null or p_bill_date<=t.effective_to) and t.rate=coalesce(v_line.tax_rate,0)) then
   raise exception 'Bill tax code is inactive, not applicable or does not match its rate';
  end if;
 end loop;
 insert into public.accounting_vendor_bills(company_id,vendor_id,bill_number,vendor_reference,bill_date,due_date,currency,subtotal,tax_total,discount_total,total,status,notes,created_by)
 values(p_company_id,p_vendor_id,trim(p_bill_number),p_vendor_reference,p_bill_date,p_due_date,v_currency,0,0,0,0,'draft',p_notes,v_uid) returning id into v_id;
 for v_line in select * from jsonb_to_recordset(p_lines) as x(product_id uuid,description text,quantity numeric,unit_cost numeric,discount_amount numeric,tax_rate numeric,tax_code text,expense_account_id uuid,inventory_item boolean,inventory_location_id uuid)
 loop
  v_gross:=round(v_line.quantity*v_line.unit_cost,v_places);
  v_net:=v_gross-coalesce(v_line.discount_amount,0);
  v_tax_amount:=round(v_net*coalesce(v_line.tax_rate,0)/100,v_places);
  insert into public.accounting_vendor_bill_lines(company_id,bill_id,line_number,product_id,description,quantity,unit_cost,discount_amount,tax_rate,tax_code,expense_account_id,inventory_item,inventory_location_id,line_net,tax_amount,line_total)
  values(p_company_id,v_id,(select count(*)+1 from public.accounting_vendor_bill_lines where company_id=p_company_id and bill_id=v_id),
   v_line.product_id,trim(v_line.description),v_line.quantity,v_line.unit_cost,coalesce(v_line.discount_amount,0),coalesce(v_line.tax_rate,0),
   v_line.tax_code,v_line.expense_account_id,coalesce(v_line.inventory_item,false),v_line.inventory_location_id,v_net,v_tax_amount,v_net+v_tax_amount);
  v_subtotal:=v_subtotal+v_gross; v_tax:=v_tax+v_tax_amount; v_discount:=v_discount+coalesce(v_line.discount_amount,0);
 end loop;
 update public.accounting_vendor_bills set subtotal=v_subtotal,tax_total=v_tax,discount_total=v_discount,total=v_subtotal-v_discount+v_tax where id=v_id and company_id=p_company_id;
 perform private.accounting_audit(p_company_id,v_uid,'vendor_bill.created','vendor_bill',v_id,jsonb_build_object('bill_number',p_bill_number,'subtotal',v_subtotal,'discount',v_discount,'tax',v_tax,'total',v_subtotal-v_discount+v_tax));
 return v_id;
end;
$$;

-- Customer payment allocations require an already-posted invoice journal and a real customer.
create or replace function public.accounting_allocate_customer_payment(
 p_company_id uuid,p_payment_id uuid,p_invoice_id uuid,p_amount numeric
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_payment public.accounting_customer_payments%rowtype; v_invoice public.invoices%rowtype;
 v_allocated numeric; v_paid numeric; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_payment from public.accounting_customer_payments where company_id=p_company_id and id=p_payment_id for update;
 if not found or v_payment.status<>'draft' then raise exception 'Only draft customer payments can be allocated'; end if;
 select * into v_invoice from public.invoices where company_id=p_company_id and id=p_invoice_id for update;
 if not found or v_invoice.status::text not in ('Signed','Confirmed') or v_payment.customer_id is null or v_payment.customer_id is distinct from v_invoice.customer_id then
  raise exception 'Payment customer must match a signed/confirmed invoice customer';
 end if;
 if not exists(select 1 from public.accounting_journal_entries j where j.company_id=p_company_id and j.source_module='invoice' and j.source_record_id=p_invoice_id and j.status in ('posted','reversed')) then
  raise exception 'Invoice must be posted to the ledger before payment allocation';
 end if;
 if v_payment.currency<>v_invoice.currency then raise exception 'Payment and invoice currencies must match'; end if;
 select coalesce(sum(a.amount),0) into v_allocated from public.accounting_customer_payment_allocations a where a.company_id=p_company_id and a.payment_id=p_payment_id;
 select coalesce(sum(a.amount),0) into v_paid from public.accounting_customer_payment_allocations a join public.accounting_customer_payments p on p.company_id=a.company_id and p.id=a.payment_id
 where a.company_id=p_company_id and a.invoice_id=p_invoice_id and p.status='confirmed';
 if p_amount<=0 or v_allocated+p_amount>v_payment.amount or v_paid+p_amount>v_invoice.total then raise exception 'Allocation exceeds payment or invoice outstanding balance'; end if;
 insert into public.accounting_customer_payment_allocations(company_id,payment_id,invoice_id,amount) values(p_company_id,p_payment_id,p_invoice_id,p_amount) returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'customer_payment.allocated','customer_payment',p_payment_id,jsonb_build_object('invoice_id',p_invoice_id,'amount',p_amount));
 return v_id;
end;
$$;

-- Reconciliation must incorporate bank account opening balance and only movements after its opening date.
create or replace function public.accounting_complete_bank_reconciliation(p_company_id uuid,p_reconciliation_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_rec public.accounting_bank_reconciliations%rowtype; v_bank public.accounting_bank_accounts%rowtype;
 v_unresolved integer; v_gl numeric; v_expected numeric;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_rec from public.accounting_bank_reconciliations where company_id=p_company_id and id=p_reconciliation_id for update;
 if not found or v_rec.status<>'draft' then raise exception 'Only draft reconciliations can be completed'; end if;
 select * into v_bank from public.accounting_bank_accounts where company_id=p_company_id and id=v_rec.bank_account_id;
 select count(*) filter(where status not in ('matched','excluded')) into v_unresolved
 from public.accounting_bank_transactions
 where company_id=p_company_id and bank_account_id=v_rec.bank_account_id and transaction_date between v_rec.statement_start and v_rec.statement_end
  and (reconciliation_id is null or reconciliation_id=p_reconciliation_id);
 if v_unresolved>0 then raise exception 'All statement transactions must be matched or explicitly excluded'; end if;
 select v_rec.statement_opening_balance+coalesce(sum(credit-debit),0) into v_expected
 from public.accounting_bank_transactions where company_id=p_company_id and bank_account_id=v_rec.bank_account_id
  and transaction_date between v_rec.statement_start and v_rec.statement_end and status<>'excluded'
  and (reconciliation_id is null or reconciliation_id=p_reconciliation_id);
 if abs(v_expected-v_rec.statement_closing_balance)>0.01 then raise exception 'Statement transactions do not reconcile to closing balance'; end if;
 select v_bank.opening_balance+coalesce(sum(l.debit-l.credit),0) into v_gl
 from public.accounting_journal_entries j join public.accounting_journal_lines l on l.company_id=j.company_id and l.journal_entry_id=j.id
 where j.company_id=p_company_id and j.status in ('posted','reversed') and j.journal_date<=v_rec.statement_end
  and (v_bank.opening_balance_date is null or j.journal_date>v_bank.opening_balance_date) and l.account_id=v_bank.gl_account_id;
 if abs(v_gl-v_rec.statement_closing_balance)>0.01 then raise exception 'Bank GL balance (%) does not equal statement closing balance (%)',v_gl,v_rec.statement_closing_balance; end if;
 update public.accounting_bank_transactions set reconciliation_id=p_reconciliation_id,status='reconciled'
 where company_id=p_company_id and bank_account_id=v_rec.bank_account_id and transaction_date between v_rec.statement_start and v_rec.statement_end
  and status='matched' and (reconciliation_id is null or reconciliation_id=p_reconciliation_id);
 update public.accounting_bank_reconciliations set status='completed',completed_by=v_uid,completed_at=now() where id=p_reconciliation_id;
 perform private.accounting_audit(p_company_id,v_uid,'bank_reconciliation.completed','bank_reconciliation',p_reconciliation_id,
  jsonb_build_object('statement_closing_balance',v_rec.statement_closing_balance,'gl_balance',v_gl));
end;
$$;

-- Year close: zero all income-statement accounts and transfer net income/loss to configured retained earnings.
create or replace function public.accounting_close_fiscal_year(p_company_id uuid,p_fiscal_year_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_fy public.accounting_fiscal_years%rowtype; v_period public.accounting_periods%rowtype;
 v_ctrl public.accounting_control_accounts%rowtype; v_lines jsonb; v_net numeric; v_debit numeric; v_credit numeric;
 v_journal uuid; v_existing uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 select * into v_fy from public.accounting_fiscal_years where company_id=p_company_id and id=p_fiscal_year_id for update;
 if not found or v_fy.status<>'open' then raise exception 'Open fiscal year not found'; end if;
 if exists(select 1 from public.accounting_periods where company_id=p_company_id and fiscal_year_id=p_fiscal_year_id and status<>'closed') then
  raise exception 'All accounting periods must be closed before closing the fiscal year';
 end if;
 if exists(select 1 from public.accounting_journal_entries j join public.accounting_periods p on p.company_id=j.company_id and p.id=j.period_id
  where j.company_id=p_company_id and p.fiscal_year_id=p_fiscal_year_id and j.status in ('draft','submitted','approved')) then
  raise exception 'Fiscal year has journals that are not posted, rejected or reversed';
 end if;
 select id into v_existing from public.accounting_journal_entries where company_id=p_company_id and source_module='fiscal_year_close' and source_record_id=p_fiscal_year_id;
 if v_existing is null then
  select * into v_period from public.accounting_periods where company_id=p_company_id and fiscal_year_id=p_fiscal_year_id order by ends_on desc limit 1 for update;
  if not found then raise exception 'Fiscal year must contain at least one period'; end if;
  select * into v_ctrl from public.accounting_control_accounts where company_id=p_company_id;
  select jsonb_agg(jsonb_build_object('account_id',x.id,'debit',case when x.balance<0 then -x.balance else 0 end,
     'credit',case when x.balance>0 then x.balance else 0 end,'description','Year-end close: '||x.account_name) order by x.account_code),
    sum(x.balance)
  into v_lines,v_net
  from (
   select a.id,a.account_code,a.account_name,
     sum(l.debit-l.credit)::numeric(20,4) balance
   from public.accounting_chart_of_accounts a
   left join public.accounting_journal_lines l on l.company_id=a.company_id and l.account_id=a.id
   left join public.accounting_journal_entries j on j.company_id=l.company_id and j.id=l.journal_entry_id
   left join public.accounting_periods p on p.company_id=j.company_id and p.id=j.period_id
   where a.company_id=p_company_id and a.account_type in ('revenue','expense')
    and (j.id is null or (j.status in ('posted','reversed') and p.fiscal_year_id=p_fiscal_year_id))
   group by a.id,a.account_code,a.account_name
   having sum(l.debit-l.credit)<>0
  ) x;
  if coalesce(v_net,0)<>0 then
   if v_ctrl.retained_earnings_id is null then raise exception 'Configure Retained Earnings before closing a fiscal year with activity'; end if;
   v_lines:=coalesce(v_lines,'[]'::jsonb)||jsonb_build_array(jsonb_build_object(
    'account_id',v_ctrl.retained_earnings_id,
    'debit',case when v_net>0 then v_net else 0 end,
    'credit',case when v_net<0 then -v_net else 0 end,
    'description','Transfer net result to retained earnings'));
   v_journal:=private.accounting_create_posted_journal(p_company_id,v_period.ends_on,v_period.id,
    'Year-end closing journal: '||v_fy.name,coalesce((select base_currency from public.accounting_settings where company_id=p_company_id),'NGN'),
    v_lines,'fiscal_year_close',p_fiscal_year_id,v_uid,true);
  end if;
 end if;
 update public.accounting_fiscal_years set status='closed' where id=p_fiscal_year_id and company_id=p_company_id;
 perform private.accounting_audit(p_company_id,v_uid,'fiscal_year.closed','fiscal_year',p_fiscal_year_id,
  jsonb_build_object('closing_journal_id',v_journal));
end;
$$;
revoke all on function public.accounting_close_fiscal_year(uuid,uuid) from public,anon;
grant execute on function public.accounting_close_fiscal_year(uuid,uuid) to authenticated;
;
