
create or replace function private.accounting_seed_company_defaults(p_company_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare
 v_year_id uuid; v_start date; v_end date; v_month date; v_next date;
 v_ar uuid; v_ap uuid; v_rev uuid; v_disc uuid; v_ovat uuid; v_ivat uuid;
 v_inv uuid; v_cogs uuid; v_ret uuid; v_opening uuid;
 v_rec record;
begin
 if not exists(select 1 from public.companies where id=p_company_id) then return; end if;
 insert into public.accounting_settings(company_id,base_currency,decimal_places,require_separate_approver)
 values(p_company_id,'NGN',2,true) on conflict(company_id) do nothing;

 for v_rec in select * from (values
  ('1000','Cash and Bank','asset','debit',true,false),
  ('1100','Accounts Receivable','asset','debit',true,false),
  ('1200','Inventory','asset','debit',true,false),
  ('1300','Input VAT Recoverable','asset','debit',true,false),
  ('1500','Property, Plant and Equipment','asset','debit',false,true),
  ('1590','Accumulated Depreciation','asset','credit',false,true),
  ('2000','Accounts Payable','liability','credit',true,false),
  ('2100','Output VAT Payable','liability','credit',true,false),
  ('2200','Withholding Tax Payable','liability','credit',false,true),
  ('3000','Share Capital','equity','credit',false,true),
  ('3100','Retained Earnings','equity','credit',true,false),
  ('3200','Opening Balance Equity','equity','credit',true,false),
  ('4000','Sales Revenue','revenue','credit',true,false),
  ('4100','Sales Discounts','expense','debit',true,false),
  ('4200','Other Operating Income','revenue','credit',false,true),
  ('5000','Cost of Goods Sold','expense','debit',true,false),
  ('5100','Salaries and Wages','expense','debit',false,true),
  ('5200','Rent and Utilities','expense','debit',false,true),
  ('5300','Marketing and Advertising','expense','debit',false,true),
  ('5400','Office and Administrative Expenses','expense','debit',false,true),
  ('5500','Depreciation Expense','expense','debit',false,true),
  ('5900','Other Operating Expenses','expense','debit',false,true)
 ) as x(code,name,atype,normal,is_control,manual)
 loop
  insert into public.accounting_chart_of_accounts(company_id,account_code,account_name,account_type,normal_balance,
    is_control_account,allow_manual_posting,description)
  values(p_company_id,v_rec.code,v_rec.name,v_rec.atype,v_rec.normal,v_rec.is_control,v_rec.manual,
    'Default Nigerian SME chart of accounts; customize with your accountant')
  on conflict do nothing;
 end loop;

 select id into v_ar from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='1100' and account_type='asset' and is_active;
 select id into v_ap from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='2000' and account_type='liability' and is_active;
 select id into v_rev from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='4000' and account_type='revenue' and is_active;
 select id into v_disc from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='4100' and account_type='expense' and is_active;
 select id into v_ovat from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='2100' and account_type='liability' and is_active;
 select id into v_ivat from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='1300' and account_type='asset' and is_active;
 select id into v_inv from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='1200' and account_type='asset' and is_active;
 select id into v_cogs from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='5000' and account_type='expense' and is_active;
 select id into v_ret from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='3100' and account_type='equity' and is_active;
 select id into v_opening from public.accounting_chart_of_accounts where company_id=p_company_id and account_code='3200' and account_type='equity' and is_active;

 if v_ar is null or v_ap is null or v_rev is null or v_disc is null or v_ovat is null or v_ivat is null or v_inv is null or v_cogs is null or v_ret is null or v_opening is null then
  raise exception 'Default control accounts could not be resolved for company %; review conflicting chart codes',p_company_id;
 end if;

 insert into public.accounting_control_accounts(company_id,accounts_receivable_id,accounts_payable_id,sales_revenue_id,
  sales_discount_id,output_vat_id,input_vat_id,inventory_asset_id,cost_of_goods_sold_id,retained_earnings_id,opening_balance_equity_id)
 values(p_company_id,v_ar,v_ap,v_rev,v_disc,v_ovat,v_ivat,v_inv,v_cogs,v_ret,v_opening)
 on conflict(company_id) do update set
  accounts_receivable_id=coalesce(public.accounting_control_accounts.accounts_receivable_id,excluded.accounts_receivable_id),
  accounts_payable_id=coalesce(public.accounting_control_accounts.accounts_payable_id,excluded.accounts_payable_id),
  sales_revenue_id=coalesce(public.accounting_control_accounts.sales_revenue_id,excluded.sales_revenue_id),
  sales_discount_id=coalesce(public.accounting_control_accounts.sales_discount_id,excluded.sales_discount_id),
  output_vat_id=coalesce(public.accounting_control_accounts.output_vat_id,excluded.output_vat_id),
  input_vat_id=coalesce(public.accounting_control_accounts.input_vat_id,excluded.input_vat_id),
  inventory_asset_id=coalesce(public.accounting_control_accounts.inventory_asset_id,excluded.inventory_asset_id),
  cost_of_goods_sold_id=coalesce(public.accounting_control_accounts.cost_of_goods_sold_id,excluded.cost_of_goods_sold_id),
  retained_earnings_id=coalesce(public.accounting_control_accounts.retained_earnings_id,excluded.retained_earnings_id),
  opening_balance_equity_id=coalesce(public.accounting_control_accounts.opening_balance_equity_id,excluded.opening_balance_equity_id),
  updated_at=now();

 if not exists(select 1 from public.accounting_fiscal_years where company_id=p_company_id) then
  v_start:=make_date(extract(year from current_date)::integer,1,1);
  v_end:=make_date(extract(year from current_date)::integer,12,31);
  insert into public.accounting_fiscal_years(company_id,name,starts_on,ends_on,status)
  values(p_company_id,extract(year from current_date)::integer::text,v_start,v_end,'open')
  returning id into v_year_id;
  v_month:=v_start;
  while v_month<=v_end loop
   v_next:=(v_month+interval '1 month')::date;
   insert into public.accounting_periods(company_id,fiscal_year_id,name,starts_on,ends_on,status)
   values(p_company_id,v_year_id,to_char(v_month,'Mon YYYY'),v_month,v_next-1,'open');
   v_month:=v_next;
  end loop;
 end if;

 if not exists(select 1 from public.accounting_inventory_locations where company_id=p_company_id and is_active and is_default) then
  insert into public.accounting_inventory_locations(company_id,location_code,location_name,address,is_active,is_default)
  values(p_company_id,'MAIN','Main Warehouse','{}'::jsonb,true,true)
  on conflict do nothing;
 end if;
end;
$$;
revoke all on function private.accounting_seed_company_defaults(uuid) from public,anon,authenticated,service_role;

create or replace function private.accounting_seed_new_company()
returns trigger language plpgsql security definer set search_path=''
as $$
begin
 perform private.accounting_seed_company_defaults(new.id);
 return new;
end;
$$;
revoke all on function private.accounting_seed_new_company() from public,anon,authenticated,service_role;

drop trigger if exists trg_accounting_seed_new_company on public.companies;
create trigger trg_accounting_seed_new_company after insert on public.companies
for each row execute function private.accounting_seed_new_company();

do $$
declare v_company record;
begin
 for v_company in
  select c.id from public.companies c
  where exists(select 1 from public.company_members cm where cm.company_id=c.id and cm.status='Active')
 loop
  perform private.accounting_seed_company_defaults(v_company.id);
 end loop;
end $$;
;
