
-- TS-Flow accounting operational workflows: vendors, bills, payments, bank reconciliation, inventory and tax reporting.

create or replace function public.accounting_create_vendor(
 p_company_id uuid,p_vendor_code text,p_vendor_name text,p_email text default null,
 p_phone text default null,p_tin text default null,p_currency text default 'NGN',
 p_payment_terms_days integer default 30,p_address jsonb default '{}'::jsonb
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if length(trim(coalesce(p_vendor_code,'')))=0 or length(trim(coalesce(p_vendor_name,'')))=0 then
   raise exception 'Vendor code and name are required' using errcode='22023';
 end if;
 if p_payment_terms_days<0 or p_payment_terms_days>3650 then raise exception 'Invalid payment terms'; end if;
 insert into public.accounting_vendors(company_id,vendor_code,vendor_name,email,phone,tin,currency,payment_terms_days,address,created_by)
 values(p_company_id,trim(p_vendor_code),trim(p_vendor_name),nullif(trim(p_email),''),nullif(trim(p_phone),''),
        nullif(trim(p_tin),''),upper(coalesce(p_currency,'NGN')),p_payment_terms_days,coalesce(p_address,'{}'::jsonb),v_uid)
 returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'vendor.created','vendor',v_id,'{}'::jsonb);
 return v_id;
end;
$$;
revoke all on function public.accounting_create_vendor(uuid,text,text,text,text,text,text,integer,jsonb) from public,anon;
grant execute on function public.accounting_create_vendor(uuid,text,text,text,text,text,text,integer,jsonb) to authenticated;

create or replace function public.accounting_create_vendor_bill(
 p_company_id uuid,p_vendor_id uuid,p_bill_number text,p_bill_date date,p_due_date date,
 p_currency text,p_lines jsonb,p_vendor_reference text default null,p_notes text default null
) returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_id uuid; v_currency text; v_places smallint;
 v_subtotal numeric(20,4):=0; v_tax numeric(20,4):=0; v_discount numeric(20,4):=0;
 v_line record; v_net numeric(20,4); v_tax_amount numeric(20,4); v_total numeric(20,4);
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select base_currency,decimal_places into v_currency,v_places from public.accounting_settings where company_id=p_company_id;
 v_currency:=coalesce(v_currency,'NGN'); v_places:=coalesce(v_places,2);
 if upper(coalesce(p_currency,v_currency))<>v_currency then raise exception 'Bill currency must match company base currency (%)',v_currency; end if;
 if p_bill_date is null or p_due_date<p_bill_date or length(trim(coalesce(p_bill_number,'')))=0 then
  raise exception 'Bill number, bill date and valid due date are required';
 end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>500 then
  raise exception 'A vendor bill requires between 1 and 500 lines';
 end if;
 if not exists(select 1 from public.accounting_vendors where company_id=p_company_id and id=p_vendor_id and is_active) then
  raise exception 'Active vendor not found in this company';
 end if;
 for v_line in
  select * from jsonb_to_recordset(p_lines) as x(
   product_id uuid,description text,quantity numeric,unit_cost numeric,discount_amount numeric,
   tax_rate numeric,tax_code text,expense_account_id uuid,inventory_item boolean,inventory_location_id uuid
  )
 loop
  if length(trim(coalesce(v_line.description,'')))=0 or coalesce(v_line.quantity,0)<=0
    or coalesce(v_line.unit_cost,-1)<0 or coalesce(v_line.discount_amount,0)<0
    or coalesce(v_line.discount_amount,0)>v_line.quantity*v_line.unit_cost
    or coalesce(v_line.tax_rate,0)<0 or coalesce(v_line.tax_rate,0)>100 then
    raise exception 'Vendor bill contains invalid line values';
  end if;
  if coalesce(v_line.inventory_item,false) then
   if v_line.product_id is null or v_line.inventory_location_id is null
    or not exists(select 1 from public.products p where p.company_id=p_company_id and p.id=v_line.product_id and p.item_type='goods')
    or not exists(select 1 from public.accounting_inventory_locations l where l.company_id=p_company_id and l.id=v_line.inventory_location_id and l.is_active) then
    raise exception 'Inventory bill lines require a goods product and active company inventory location';
   end if;
  elsif v_line.expense_account_id is null or not exists(
    select 1 from public.accounting_chart_of_accounts a
    where a.company_id=p_company_id and a.id=v_line.expense_account_id and a.is_active and a.account_type='expense'
  ) then raise exception 'Non-inventory bill lines require an active expense account'; end if;
  if v_line.tax_code is not null and not exists(
    select 1 from public.accounting_tax_codes t where t.company_id=p_company_id and t.code=v_line.tax_code
     and t.is_active and t.applies_to in ('purchases','both')
     and p_bill_date>=t.effective_from and (t.effective_to is null or p_bill_date<=t.effective_to)
     and t.rate=coalesce(v_line.tax_rate,0)
  ) then raise exception 'Bill tax code is inactive, not applicable or does not match its tax rate'; end if;
 end loop;

 insert into public.accounting_vendor_bills(company_id,vendor_id,bill_number,vendor_reference,bill_date,due_date,
   currency,subtotal,tax_total,discount_total,total,status,notes,created_by)
 values(p_company_id,p_vendor_id,trim(p_bill_number),p_vendor_reference,p_bill_date,p_due_date,v_currency,0,0,0,0,'draft',p_notes,v_uid)
 returning id into v_id;

 for v_line in
  select * from jsonb_to_recordset(p_lines) as x(
   product_id uuid,description text,quantity numeric,unit_cost numeric,discount_amount numeric,
   tax_rate numeric,tax_code text,expense_account_id uuid,inventory_item boolean,inventory_location_id uuid
  )
 loop
  v_net:=round(v_line.quantity*v_line.unit_cost-coalesce(v_line.discount_amount,0),v_places);
  v_tax_amount:=round(v_net*coalesce(v_line.tax_rate,0)/100,v_places);
  v_total:=v_net+v_tax_amount;
  insert into public.accounting_vendor_bill_lines(company_id,bill_id,line_number,product_id,description,quantity,
   unit_cost,discount_amount,tax_rate,tax_code,expense_account_id,inventory_item,inventory_location_id,
   line_net,tax_amount,line_total)
  values(p_company_id,v_id,
   (select count(*)+1 from public.accounting_vendor_bill_lines where company_id=p_company_id and bill_id=v_id),
   v_line.product_id,trim(v_line.description),v_line.quantity,v_line.unit_cost,coalesce(v_line.discount_amount,0),
   coalesce(v_line.tax_rate,0),v_line.tax_code,v_line.expense_account_id,coalesce(v_line.inventory_item,false),
   v_line.inventory_location_id,v_net,v_tax_amount,v_total);
  v_subtotal:=v_subtotal+v_net; v_tax:=v_tax+v_tax_amount; v_discount:=v_discount+coalesce(v_line.discount_amount,0);
 end loop;
 update public.accounting_vendor_bills set subtotal=v_subtotal,tax_total=v_tax,discount_total=v_discount,total=v_subtotal+v_tax
 where id=v_id and company_id=p_company_id;
 perform private.accounting_audit(p_company_id,v_uid,'vendor_bill.created','vendor_bill',v_id,
  jsonb_build_object('bill_number',p_bill_number,'subtotal',v_subtotal,'tax',v_tax,'total',v_subtotal+v_tax));
 return v_id;
end;
$$;
revoke all on function public.accounting_create_vendor_bill(uuid,uuid,text,date,date,text,jsonb,text,text) from public,anon;
grant execute on function public.accounting_create_vendor_bill(uuid,uuid,text,date,date,text,jsonb,text,text) to authenticated;

create or replace function public.accounting_submit_vendor_bill(p_company_id uuid,p_bill_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_bill public.accounting_vendor_bills%rowtype;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_bill from public.accounting_vendor_bills where company_id=p_company_id and id=p_bill_id for update;
 if not found or v_bill.status<>'draft' then raise exception 'Only draft bills can be submitted'; end if;
 if not exists(select 1 from public.accounting_vendor_bill_lines where company_id=p_company_id and bill_id=p_bill_id) then
  raise exception 'A bill must contain at least one line';
 end if;
 update public.accounting_vendor_bills set status='submitted',updated_at=now() where id=p_bill_id;
 perform private.accounting_audit(p_company_id,v_uid,'vendor_bill.submitted','vendor_bill',p_bill_id,'{}'::jsonb);
end;
$$;
revoke all on function public.accounting_submit_vendor_bill(uuid,uuid) from public,anon;
grant execute on function public.accounting_submit_vendor_bill(uuid,uuid) to authenticated;

create or replace function public.accounting_approve_vendor_bill(p_company_id uuid,p_bill_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_bill public.accounting_vendor_bills%rowtype; v_separate boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_bill from public.accounting_vendor_bills where company_id=p_company_id and id=p_bill_id for update;
 if not found or v_bill.status<>'submitted' then raise exception 'Only submitted bills can be approved'; end if;
 select coalesce(require_separate_approver,false) into v_separate from public.accounting_settings where company_id=p_company_id;
 if coalesce(v_separate,false) and v_bill.created_by=v_uid then raise exception 'A different authorized user must approve this bill'; end if;
 update public.accounting_vendor_bills set status='approved',approved_by=v_uid,approved_at=now(),updated_at=now() where id=p_bill_id;
 perform private.accounting_audit(p_company_id,v_uid,'vendor_bill.approved','vendor_bill',p_bill_id,'{}'::jsonb);
end;
$$;
revoke all on function public.accounting_approve_vendor_bill(uuid,uuid) from public,anon;
grant execute on function public.accounting_approve_vendor_bill(uuid,uuid) to authenticated;

create or replace function public.accounting_post_vendor_bill(p_company_id uuid,p_bill_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_bill public.accounting_vendor_bills%rowtype; v_ctrl public.accounting_control_accounts%rowtype;
 v_period public.accounting_periods%rowtype; v_currency text; v_lines jsonb:='[]'::jsonb;
 v_line record; v_journal uuid; v_separate boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_bill from public.accounting_vendor_bills where company_id=p_company_id and id=p_bill_id for update;
 if not found or v_bill.status<>'approved' then raise exception 'Only approved vendor bills can be posted'; end if;
 select id into v_journal from public.accounting_journal_entries where company_id=p_company_id and source_module='vendor_bill' and source_record_id=p_bill_id;
 if v_journal is not null then return v_journal; end if;
 select base_currency into v_currency from public.accounting_settings where company_id=p_company_id;
 if upper(v_bill.currency)<>coalesce(v_currency,'NGN') then raise exception 'Bill currency must match company base currency'; end if;
 select * into v_period from public.accounting_periods where company_id=p_company_id
  and v_bill.bill_date between starts_on and ends_on and status='open' order by starts_on limit 1 for share;
 if not found then raise exception 'No open period contains the bill date'; end if;
 select * into v_ctrl from public.accounting_control_accounts where company_id=p_company_id;
 if not found or v_ctrl.accounts_payable_id is null then raise exception 'Configure Accounts Payable before posting vendor bills'; end if;
 if v_bill.tax_total>0 and v_ctrl.input_vat_id is null then raise exception 'Configure Input VAT before posting taxable vendor bills'; end if;
 for v_line in select * from public.accounting_vendor_bill_lines where company_id=p_company_id and bill_id=p_bill_id order by line_number
 loop
  if v_line.inventory_item then
   if v_ctrl.inventory_asset_id is null then raise exception 'Configure Inventory Asset before posting inventory bills'; end if;
   perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||v_line.product_id::text||':'||v_line.inventory_location_id::text,0));
   insert into public.accounting_inventory_movements(company_id,product_id,location_id,movement_date,movement_type,
    quantity_in,quantity_out,unit_cost,source_module,source_record_id,reference,created_by)
   values(p_company_id,v_line.product_id,v_line.inventory_location_id,v_bill.bill_date,'purchase_receipt',
    v_line.quantity,0,round(v_line.line_net/v_line.quantity,4),'vendor_bill',p_bill_id,v_bill.bill_number,v_uid);
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_ctrl.inventory_asset_id,'debit',v_line.line_net,'credit',0,'description',v_line.description));
  else
   v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_line.expense_account_id,'debit',v_line.line_net,'credit',0,'description',v_line.description));
  end if;
 end loop;
 if v_bill.tax_total>0 then
  v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_ctrl.input_vat_id,'debit',v_bill.tax_total,'credit',0,'description','Input VAT - '||v_bill.bill_number));
 end if;
 v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_id',v_ctrl.accounts_payable_id,'debit',0,'credit',v_bill.total,'description','Accounts payable - '||v_bill.bill_number));
 v_journal:=private.accounting_create_posted_journal(p_company_id,v_bill.bill_date,v_period.id,
  'Vendor bill: '||v_bill.bill_number,v_bill.currency,v_lines,'vendor_bill',p_bill_id,v_uid,false);
 update public.accounting_vendor_bills set status='posted',posted_journal_id=v_journal,updated_at=now() where id=p_bill_id;
 perform private.accounting_audit(p_company_id,v_uid,'vendor_bill.posted','vendor_bill',p_bill_id,jsonb_build_object('journal_id',v_journal));
 return v_journal;
end;
$$;
revoke all on function public.accounting_post_vendor_bill(uuid,uuid) from public,anon;
grant execute on function public.accounting_post_vendor_bill(uuid,uuid) to authenticated;

create or replace function public.accounting_create_customer_payment(
 p_company_id uuid,p_payment_number text,p_payment_date date,p_amount numeric,p_currency text,
 p_payment_method text,p_bank_account_id uuid,p_customer_id uuid default null,p_reference text default null,p_notes text default null
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_id uuid; v_base text;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select base_currency into v_base from public.accounting_settings where company_id=p_company_id;
 if upper(coalesce(p_currency,v_base))<>coalesce(v_base,'NGN') then raise exception 'Payment currency must match company base currency'; end if;
 if p_amount<=0 or p_payment_date is null or length(trim(coalesce(p_payment_number,'')))=0 then raise exception 'Payment number, date and positive amount are required'; end if;
 if p_customer_id is not null and not exists(select 1 from public.customers where company_id=p_company_id and id=p_customer_id) then raise exception 'Customer does not belong to this company'; end if;
 if not exists(select 1 from public.accounting_bank_accounts b where b.company_id=p_company_id and b.id=p_bank_account_id and b.is_active) then raise exception 'Active bank/cash account is required'; end if;
 insert into public.accounting_customer_payments(company_id,customer_id,payment_number,payment_date,amount,currency,
  payment_method,bank_account_id,reference,notes,created_by)
 values(p_company_id,p_customer_id,trim(p_payment_number),p_payment_date,p_amount,upper(p_currency),p_payment_method,p_bank_account_id,p_reference,p_notes,v_uid)
 returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'customer_payment.created','customer_payment',v_id,'{}'::jsonb);
 return v_id;
end;
$$;
revoke all on function public.accounting_create_customer_payment(uuid,text,date,numeric,text,text,uuid,uuid,text,text) from public,anon;
grant execute on function public.accounting_create_customer_payment(uuid,text,date,numeric,text,text,uuid,uuid,text,text) to authenticated;

create or replace function public.accounting_create_vendor_payment(
 p_company_id uuid,p_vendor_id uuid,p_payment_number text,p_payment_date date,p_amount numeric,p_currency text,
 p_payment_method text,p_bank_account_id uuid,p_reference text default null,p_notes text default null
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_id uuid; v_base text;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select base_currency into v_base from public.accounting_settings where company_id=p_company_id;
 if upper(coalesce(p_currency,v_base))<>coalesce(v_base,'NGN') then raise exception 'Payment currency must match company base currency'; end if;
 if p_amount<=0 or p_payment_date is null or length(trim(coalesce(p_payment_number,'')))=0 then raise exception 'Payment number, date and positive amount are required'; end if;
 if not exists(select 1 from public.accounting_vendors where company_id=p_company_id and id=p_vendor_id and is_active) then raise exception 'Active vendor not found'; end if;
 if not exists(select 1 from public.accounting_bank_accounts b where b.company_id=p_company_id and b.id=p_bank_account_id and b.is_active) then raise exception 'Active bank/cash account is required'; end if;
 insert into public.accounting_vendor_payments(company_id,vendor_id,payment_number,payment_date,amount,currency,
  payment_method,bank_account_id,reference,notes,created_by)
 values(p_company_id,p_vendor_id,trim(p_payment_number),p_payment_date,p_amount,upper(p_currency),p_payment_method,p_bank_account_id,p_reference,p_notes,v_uid)
 returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'vendor_payment.created','vendor_payment',v_id,'{}'::jsonb);
 return v_id;
end;
$$;
revoke all on function public.accounting_create_vendor_payment(uuid,uuid,text,date,numeric,text,text,uuid,text,text) from public,anon;
grant execute on function public.accounting_create_vendor_payment(uuid,uuid,text,date,numeric,text,text,uuid,text,text) to authenticated;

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
 if not found or v_invoice.status::text not in ('Signed','Confirmed') then raise exception 'Only signed/confirmed invoices can receive payment allocations'; end if;
 if v_payment.customer_id is not null and v_payment.customer_id<>v_invoice.customer_id then raise exception 'Payment customer does not match invoice customer'; end if;
 if v_payment.currency<>v_invoice.currency then raise exception 'Payment and invoice currencies must match'; end if;
 select coalesce(sum(a.amount),0) into v_allocated from public.accounting_customer_payment_allocations a where a.company_id=p_company_id and a.payment_id=p_payment_id;
 select coalesce(sum(a.amount),0) into v_paid from public.accounting_customer_payment_allocations a
 join public.accounting_customer_payments p on p.company_id=a.company_id and p.id=a.payment_id
 where a.company_id=p_company_id and a.invoice_id=p_invoice_id and p.status='confirmed';
 if p_amount<=0 or v_allocated+p_amount>v_payment.amount or v_paid+p_amount>v_invoice.total then raise exception 'Allocation exceeds payment or invoice outstanding balance'; end if;
 insert into public.accounting_customer_payment_allocations(company_id,payment_id,invoice_id,amount)
 values(p_company_id,p_payment_id,p_invoice_id,p_amount) returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'customer_payment.allocated','customer_payment',p_payment_id,
  jsonb_build_object('invoice_id',p_invoice_id,'amount',p_amount));
 return v_id;
end;
$$;
revoke all on function public.accounting_allocate_customer_payment(uuid,uuid,uuid,numeric) from public,anon;
grant execute on function public.accounting_allocate_customer_payment(uuid,uuid,uuid,numeric) to authenticated;

create or replace function public.accounting_allocate_vendor_payment(
 p_company_id uuid,p_payment_id uuid,p_bill_id uuid,p_amount numeric
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_payment public.accounting_vendor_payments%rowtype; v_bill public.accounting_vendor_bills%rowtype;
 v_allocated numeric; v_paid numeric; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_payment from public.accounting_vendor_payments where company_id=p_company_id and id=p_payment_id for update;
 if not found or v_payment.status<>'draft' then raise exception 'Only draft vendor payments can be allocated'; end if;
 select * into v_bill from public.accounting_vendor_bills where company_id=p_company_id and id=p_bill_id for update;
 if not found or v_bill.status not in ('posted','partially_paid','paid') then raise exception 'Only posted vendor bills can receive payment allocations'; end if;
 if v_payment.vendor_id<>v_bill.vendor_id then raise exception 'Payment vendor does not match bill vendor'; end if;
 if v_payment.currency<>v_bill.currency then raise exception 'Payment and bill currencies must match'; end if;
 select coalesce(sum(amount),0) into v_allocated from public.accounting_vendor_payment_allocations where company_id=p_company_id and payment_id=p_payment_id;
 select coalesce(sum(a.amount),0) into v_paid from public.accounting_vendor_payment_allocations a
 join public.accounting_vendor_payments p on p.company_id=a.company_id and p.id=a.payment_id
 where a.company_id=p_company_id and a.bill_id=p_bill_id and p.status='confirmed';
 if p_amount<=0 or v_allocated+p_amount>v_payment.amount or v_paid+p_amount>v_bill.total then raise exception 'Allocation exceeds payment or bill outstanding balance'; end if;
 insert into public.accounting_vendor_payment_allocations(company_id,payment_id,bill_id,amount)
 values(p_company_id,p_payment_id,p_bill_id,p_amount) returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'vendor_payment.allocated','vendor_payment',p_payment_id,
  jsonb_build_object('bill_id',p_bill_id,'amount',p_amount));
 return v_id;
end;
$$;
revoke all on function public.accounting_allocate_vendor_payment(uuid,uuid,uuid,numeric) from public,anon;
grant execute on function public.accounting_allocate_vendor_payment(uuid,uuid,uuid,numeric) to authenticated;

create or replace function public.accounting_confirm_customer_payment(p_company_id uuid,p_payment_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_payment public.accounting_customer_payments%rowtype; v_ctrl public.accounting_control_accounts%rowtype;
 v_bank public.accounting_bank_accounts%rowtype; v_period public.accounting_periods%rowtype;
 v_alloc numeric; v_lines jsonb; v_journal uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_payment from public.accounting_customer_payments where company_id=p_company_id and id=p_payment_id for update;
 if not found then raise exception 'Customer payment not found'; end if;
 if v_payment.status='confirmed' and v_payment.journal_id is not null then return v_payment.journal_id; end if;
 if v_payment.status<>'draft' then raise exception 'Only draft customer payments can be confirmed'; end if;
 select coalesce(sum(amount),0) into v_alloc from public.accounting_customer_payment_allocations where company_id=p_company_id and payment_id=p_payment_id;
 if v_alloc<>v_payment.amount then raise exception 'Allocate the full payment amount to signed invoices before confirmation'; end if;
 if exists(select 1 from public.accounting_customer_payment_allocations a join public.invoices i on i.company_id=a.company_id and i.id=a.invoice_id where a.company_id=p_company_id and a.payment_id=p_payment_id and (i.status::text not in ('Signed','Confirmed') or i.customer_id is distinct from v_payment.customer_id)) then
  raise exception 'Payment allocations include an invalid invoice or customer';
 end if;
 select * into v_bank from public.accounting_bank_accounts where company_id=p_company_id and id=v_payment.bank_account_id and is_active;
 select * into v_ctrl from public.accounting_control_accounts where company_id=p_company_id;
 if not found or v_ctrl.accounts_receivable_id is null or v_bank.id is null then raise exception 'Configure Accounts Receivable and active bank account'; end if;
 select * into v_period from public.accounting_periods where company_id=p_company_id and v_payment.payment_date between starts_on and ends_on and status='open' order by starts_on limit 1 for share;
 if not found then raise exception 'No open period contains the payment date'; end if;
 v_lines:=jsonb_build_array(
  jsonb_build_object('account_id',v_bank.gl_account_id,'debit',v_payment.amount,'credit',0,'description','Customer receipt '||v_payment.payment_number),
  jsonb_build_object('account_id',v_ctrl.accounts_receivable_id,'debit',0,'credit',v_payment.amount,'description','Accounts receivable receipt')
 );
 v_journal:=private.accounting_create_posted_journal(p_company_id,v_payment.payment_date,v_period.id,
  'Customer receipt: '||v_payment.payment_number,v_payment.currency,v_lines,'customer_payment',p_payment_id,v_uid,false);
 update public.accounting_customer_payments set status='confirmed',confirmed_by=v_uid,confirmed_at=now(),journal_id=v_journal,updated_at=now() where id=p_payment_id;
 update public.accounting_invoice_posting_queue q set updated_at=now()
 where q.company_id=p_company_id and q.invoice_id in (select invoice_id from public.accounting_customer_payment_allocations where payment_id=p_payment_id and company_id=p_company_id);
 perform private.accounting_audit(p_company_id,v_uid,'customer_payment.confirmed','customer_payment',p_payment_id,jsonb_build_object('journal_id',v_journal));
 return v_journal;
end;
$$;
revoke all on function public.accounting_confirm_customer_payment(uuid,uuid) from public,anon;
grant execute on function public.accounting_confirm_customer_payment(uuid,uuid) to authenticated;

create or replace function public.accounting_confirm_vendor_payment(p_company_id uuid,p_payment_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_payment public.accounting_vendor_payments%rowtype; v_ctrl public.accounting_control_accounts%rowtype;
 v_bank public.accounting_bank_accounts%rowtype; v_period public.accounting_periods%rowtype;
 v_alloc numeric; v_lines jsonb; v_journal uuid; v_bill record;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_payment from public.accounting_vendor_payments where company_id=p_company_id and id=p_payment_id for update;
 if not found then raise exception 'Vendor payment not found'; end if;
 if v_payment.status='confirmed' and v_payment.journal_id is not null then return v_payment.journal_id; end if;
 if v_payment.status<>'draft' then raise exception 'Only draft vendor payments can be confirmed'; end if;
 select coalesce(sum(amount),0) into v_alloc from public.accounting_vendor_payment_allocations where company_id=p_company_id and payment_id=p_payment_id;
 if v_alloc<>v_payment.amount then raise exception 'Allocate the full payment amount to posted vendor bills before confirmation'; end if;
 for v_bill in
  select b.id,b.vendor_id,b.currency,b.status from public.accounting_vendor_payment_allocations a
  join public.accounting_vendor_bills b on b.company_id=a.company_id and b.id=a.bill_id
  where a.company_id=p_company_id and a.payment_id=p_payment_id
 loop
  if v_bill.vendor_id<>v_payment.vendor_id or v_bill.currency<>v_payment.currency or v_bill.status not in ('posted','partially_paid','paid') then
   raise exception 'Payment allocations include an invalid vendor bill';
  end if;
 end loop;
 select * into v_bank from public.accounting_bank_accounts where company_id=p_company_id and id=v_payment.bank_account_id and is_active;
 select * into v_ctrl from public.accounting_control_accounts where company_id=p_company_id;
 if not found or v_ctrl.accounts_payable_id is null or v_bank.id is null then raise exception 'Configure Accounts Payable and active bank account'; end if;
 select * into v_period from public.accounting_periods where company_id=p_company_id and v_payment.payment_date between starts_on and ends_on and status='open' order by starts_on limit 1 for share;
 if not found then raise exception 'No open period contains the payment date'; end if;
 v_lines:=jsonb_build_array(
  jsonb_build_object('account_id',v_ctrl.accounts_payable_id,'debit',v_payment.amount,'credit',0,'description','Accounts payable payment'),
  jsonb_build_object('account_id',v_bank.gl_account_id,'debit',0,'credit',v_payment.amount,'description','Vendor payment '||v_payment.payment_number)
 );
 v_journal:=private.accounting_create_posted_journal(p_company_id,v_payment.payment_date,v_period.id,
  'Vendor payment: '||v_payment.payment_number,v_payment.currency,v_lines,'vendor_payment',p_payment_id,v_uid,false);
 update public.accounting_vendor_payments set status='confirmed',confirmed_by=v_uid,confirmed_at=now(),journal_id=v_journal,updated_at=now() where id=p_payment_id;
 update public.accounting_vendor_bills b set status=case
  when coalesce((select sum(a.amount) from public.accounting_vendor_payment_allocations a join public.accounting_vendor_payments p on p.company_id=a.company_id and p.id=a.payment_id where a.company_id=p_company_id and a.bill_id=b.id and p.status='confirmed'),0)>=b.total then 'paid'
  else 'partially_paid' end,updated_at=now()
 where b.company_id=p_company_id and b.id in (select bill_id from public.accounting_vendor_payment_allocations where company_id=p_company_id and payment_id=p_payment_id);
 perform private.accounting_audit(p_company_id,v_uid,'vendor_payment.confirmed','vendor_payment',p_payment_id,jsonb_build_object('journal_id',v_journal));
 return v_journal;
end;
$$;
revoke all on function public.accounting_confirm_vendor_payment(uuid,uuid) from public,anon;
grant execute on function public.accounting_confirm_vendor_payment(uuid,uuid) to authenticated;

create or replace function public.accounting_create_bank_reconciliation(
 p_company_id uuid,p_bank_account_id uuid,p_statement_start date,p_statement_end date,
 p_opening_balance numeric,p_closing_balance numeric
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if p_statement_end<p_statement_start then raise exception 'Statement end date must not precede start date'; end if;
 if not exists(select 1 from public.accounting_bank_accounts where company_id=p_company_id and id=p_bank_account_id and is_active) then raise exception 'Active bank account not found'; end if;
 if exists(select 1 from public.accounting_bank_reconciliations where company_id=p_company_id and bank_account_id=p_bank_account_id and status='completed' and daterange(statement_start,statement_end,'[]') && daterange(p_statement_start,p_statement_end,'[]')) then
  raise exception 'Statement dates overlap an already completed reconciliation';
 end if;
 insert into public.accounting_bank_reconciliations(company_id,bank_account_id,statement_start,statement_end,statement_opening_balance,statement_closing_balance,created_by)
 values(p_company_id,p_bank_account_id,p_statement_start,p_statement_end,p_opening_balance,p_closing_balance,v_uid)
 returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'bank_reconciliation.created','bank_reconciliation',v_id,'{}'::jsonb);
 return v_id;
end;
$$;
revoke all on function public.accounting_create_bank_reconciliation(uuid,uuid,date,date,numeric,numeric) from public,anon;
grant execute on function public.accounting_create_bank_reconciliation(uuid,uuid,date,date,numeric,numeric) to authenticated;

create or replace function public.accounting_import_bank_transactions(
 p_company_id uuid,p_bank_account_id uuid,p_rows jsonb
) returns integer language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_row record; v_inserted integer:=0; v_count integer;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>5000 then raise exception 'Import requires a JSON array of at most 5000 rows'; end if;
 if not exists(select 1 from public.accounting_bank_accounts where company_id=p_company_id and id=p_bank_account_id and is_active) then raise exception 'Active bank account not found'; end if;
 for v_row in select * from jsonb_to_recordset(p_rows) as x(
  transaction_date date,value_date date,description text,reference text,debit numeric,credit numeric,external_id text
 ) loop
  if v_row.transaction_date is null or length(trim(coalesce(v_row.description,'')))=0
    or coalesce(v_row.debit,0)<0 or coalesce(v_row.credit,0)<0
    or ((coalesce(v_row.debit,0)>0)::integer+(coalesce(v_row.credit,0)>0)::integer)<>1 then
   raise exception 'Bank import contains an invalid transaction row';
  end if;
  insert into public.accounting_bank_transactions(company_id,bank_account_id,transaction_date,value_date,description,reference,debit,credit,source,external_id)
  values(p_company_id,p_bank_account_id,v_row.transaction_date,v_row.value_date,trim(v_row.description),v_row.reference,
    coalesce(v_row.debit,0),coalesce(v_row.credit,0),'csv_import',nullif(trim(v_row.external_id),''))
  on conflict(company_id,bank_account_id,external_id) do nothing;
  get diagnostics v_count=row_count;
  v_inserted:=v_inserted+v_count;
 end loop;
 perform private.accounting_audit(p_company_id,v_uid,'bank_transactions.imported','bank_account',p_bank_account_id,
  jsonb_build_object('inserted_count',v_inserted));
 return v_inserted;
end;
$$;
revoke all on function public.accounting_import_bank_transactions(uuid,uuid,jsonb) from public,anon;
grant execute on function public.accounting_import_bank_transactions(uuid,uuid,jsonb) to authenticated;

create or replace function public.accounting_match_bank_transaction(
 p_company_id uuid,p_transaction_id uuid,p_journal_id uuid
) returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_tx public.accounting_bank_transactions%rowtype; v_bank public.accounting_bank_accounts%rowtype;
 v_j public.accounting_journal_entries%rowtype; v_debit numeric; v_credit numeric;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_tx from public.accounting_bank_transactions where company_id=p_company_id and id=p_transaction_id for update;
 if not found or v_tx.status<>'unmatched' then raise exception 'Only unmatched bank transactions can be matched'; end if;
 select * into v_bank from public.accounting_bank_accounts where company_id=p_company_id and id=v_tx.bank_account_id;
 select * into v_j from public.accounting_journal_entries where company_id=p_company_id and id=p_journal_id and status='posted';
 if not found then raise exception 'Posted journal not found'; end if;
 if v_j.journal_date<>v_tx.transaction_date then raise exception 'Journal date must match bank transaction date'; end if;
 select coalesce(sum(debit),0),coalesce(sum(credit),0) into v_debit,v_credit
 from public.accounting_journal_lines where company_id=p_company_id and journal_entry_id=p_journal_id and account_id=v_bank.gl_account_id;
 if (v_tx.credit>0 and (v_debit-v_credit)<>v_tx.credit)
   or (v_tx.debit>0 and (v_credit-v_debit)<>v_tx.debit) then
  raise exception 'Bank transaction amount/direction does not match the selected journal bank-account line';
 end if;
 if v_debit=v_credit then raise exception 'Selected journal does not move the bank account'; end if;
 update public.accounting_bank_transactions set status='matched',matched_journal_id=p_journal_id where id=p_transaction_id;
 perform private.accounting_audit(p_company_id,v_uid,'bank_transaction.matched','bank_transaction',p_transaction_id,
  jsonb_build_object('journal_id',p_journal_id));
end;
$$;
revoke all on function public.accounting_match_bank_transaction(uuid,uuid,uuid) from public,anon;
grant execute on function public.accounting_match_bank_transaction(uuid,uuid,uuid) to authenticated;

create or replace function public.accounting_complete_bank_reconciliation(
 p_company_id uuid,p_reconciliation_id uuid
) returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_rec public.accounting_bank_reconciliations%rowtype; v_bank public.accounting_bank_accounts%rowtype;
 v_tx_count integer; v_unresolved integer; v_gl numeric; v_expected numeric;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_rec from public.accounting_bank_reconciliations where company_id=p_company_id and id=p_reconciliation_id for update;
 if not found or v_rec.status<>'draft' then raise exception 'Only draft reconciliations can be completed'; end if;
 select * into v_bank from public.accounting_bank_accounts where company_id=p_company_id and id=v_rec.bank_account_id;
 select count(*),count(*) filter(where status not in ('matched','excluded'))
 into v_tx_count,v_unresolved
 from public.accounting_bank_transactions
 where company_id=p_company_id and bank_account_id=v_rec.bank_account_id
  and transaction_date between v_rec.statement_start and v_rec.statement_end
  and (reconciliation_id is null or reconciliation_id=p_reconciliation_id);
 if v_unresolved>0 then raise exception 'All statement transactions must be matched or explicitly excluded before completion'; end if;
 select v_rec.statement_opening_balance+coalesce(sum(credit-debit),0) into v_expected
 from public.accounting_bank_transactions
 where company_id=p_company_id and bank_account_id=v_rec.bank_account_id
  and transaction_date between v_rec.statement_start and v_rec.statement_end
  and status<>'excluded' and (reconciliation_id is null or reconciliation_id=p_reconciliation_id);
 if abs(v_expected-v_rec.statement_closing_balance)>0.01 then raise exception 'Imported statement transactions do not reconcile to the supplied closing balance'; end if;
 select coalesce(sum(l.debit-l.credit),0) into v_gl
 from public.accounting_journal_entries j
 join public.accounting_journal_lines l on l.company_id=j.company_id and l.journal_entry_id=j.id
 where j.company_id=p_company_id and j.status in ('posted','reversed')
  and j.journal_date<=v_rec.statement_end and l.account_id=v_bank.gl_account_id;
 if abs(v_gl-v_rec.statement_closing_balance)>0.01 then
  raise exception 'Bank GL balance (%) does not equal statement closing balance (%)',v_gl,v_rec.statement_closing_balance;
 end if;
 update public.accounting_bank_transactions set reconciliation_id=p_reconciliation_id,status='reconciled'
 where company_id=p_company_id and bank_account_id=v_rec.bank_account_id
  and transaction_date between v_rec.statement_start and v_rec.statement_end and status='matched'
  and (reconciliation_id is null or reconciliation_id=p_reconciliation_id);
 update public.accounting_bank_reconciliations set status='completed',completed_by=v_uid,completed_at=now()
 where id=p_reconciliation_id;
 perform private.accounting_audit(p_company_id,v_uid,'bank_reconciliation.completed','bank_reconciliation',p_reconciliation_id,
  jsonb_build_object('statement_closing_balance',v_rec.statement_closing_balance,'gl_balance',v_gl,'transactions',v_tx_count));
end;
$$;
revoke all on function public.accounting_complete_bank_reconciliation(uuid,uuid) from public,anon;
grant execute on function public.accounting_complete_bank_reconciliation(uuid,uuid) to authenticated;

create or replace function public.accounting_inventory_valuation(
 p_company_id uuid,p_as_of date default current_date,p_location_id uuid default null
) returns table(product_id uuid,location_id uuid,quantity numeric,inventory_value numeric,average_unit_cost numeric)
language plpgsql stable security definer set search_path=''
as $$
begin
 perform private.accounting_assert_access(p_company_id,false);
 return query
 select m.product_id,m.location_id,
  sum(m.quantity_in-m.quantity_out)::numeric(20,4) as quantity,
  sum(m.quantity_in*m.unit_cost)-sum(m.quantity_out*m.unit_cost) as inventory_value,
  case when sum(m.quantity_in-m.quantity_out)=0 then 0
       else (sum(m.quantity_in*m.unit_cost)-sum(m.quantity_out*m.unit_cost))/sum(m.quantity_in-m.quantity_out) end as average_unit_cost
 from public.accounting_inventory_movements m
 where m.company_id=p_company_id and m.movement_date<=p_as_of
  and (p_location_id is null or m.location_id=p_location_id)
 group by m.product_id,m.location_id
 having sum(m.quantity_in-m.quantity_out)<>0
 order by m.product_id,m.location_id;
end;
$$;
revoke all on function public.accounting_inventory_valuation(uuid,date,uuid) from public,anon;
grant execute on function public.accounting_inventory_valuation(uuid,date,uuid) to authenticated;

create or replace function public.accounting_tax_summary(
 p_company_id uuid,p_from date,p_to date
) returns table(tax_direction text,account_id uuid,account_code text,account_name text,debit numeric,credit numeric,net_tax numeric)
language plpgsql stable security definer set search_path=''
as $$
declare v_ctrl public.accounting_control_accounts%rowtype;
begin
 perform private.accounting_assert_access(p_company_id,false);
 if p_to<p_from then raise exception 'Tax report end date must not precede start date'; end if;
 select * into v_ctrl from public.accounting_control_accounts where company_id=p_company_id;
 return query
 select case when l.account_id=v_ctrl.output_vat_id then 'output' else 'input' end,
  a.id,a.account_code,a.account_name,sum(l.debit),sum(l.credit),
  case when l.account_id=v_ctrl.output_vat_id then sum(l.credit-l.debit) else sum(l.debit-l.credit) end
 from public.accounting_journal_entries j
 join public.accounting_journal_lines l on l.company_id=j.company_id and l.journal_entry_id=j.id
 join public.accounting_chart_of_accounts a on a.company_id=l.company_id and a.id=l.account_id
 where j.company_id=p_company_id and j.status in ('posted','reversed')
  and j.journal_date between p_from and p_to
  and l.account_id in (v_ctrl.output_vat_id,v_ctrl.input_vat_id)
 group by l.account_id,a.id,a.account_code,a.account_name
 order by 1,2;
end;
$$;
revoke all on function public.accounting_tax_summary(uuid,date,date) from public,anon;
grant execute on function public.accounting_tax_summary(uuid,date,date) to authenticated;

-- Source-specific constraints and queue grants.
create index if not exists accounting_invoice_posting_queue_pending_idx
 on public.accounting_invoice_posting_queue(company_id,status,queued_at);
create index if not exists accounting_vendor_bill_lines_company_bill_idx
 on public.accounting_vendor_bill_lines(company_id,bill_id);
create index if not exists accounting_bank_transactions_reconciliation_idx
 on public.accounting_bank_transactions(company_id,bank_account_id,transaction_date,status);
;
