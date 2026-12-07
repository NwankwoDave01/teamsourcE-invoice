
create table if not exists public.accounting_inventory_openings(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null references public.companies(id) on delete restrict,
 effective_date date not null,
 currency text not null default 'NGN' check(currency ~ '^[A-Z]{3}$'),
 description text not null,
 status text not null default 'draft' check(status in ('draft','approved','posted','voided')),
 journal_id uuid,
 created_by uuid references auth.users(id) on delete set null,
 approved_by uuid references auth.users(id) on delete set null,
 posted_at timestamptz,
 created_at timestamptz not null default now(),
 unique(company_id,id),
 foreign key(company_id,journal_id) references public.accounting_journal_entries(company_id,id) on delete restrict
);
create table if not exists public.accounting_inventory_opening_lines(
 id uuid primary key default gen_random_uuid(),
 company_id uuid not null,
 opening_id uuid not null,
 product_id uuid not null,
 location_id uuid not null,
 quantity numeric(20,4) not null check(quantity>0),
 unit_cost numeric(20,4) not null check(unit_cost>=0),
 line_value numeric(20,4) not null check(line_value>=0),
 created_at timestamptz not null default now(),
 unique(company_id,opening_id,product_id,location_id),
 foreign key(company_id,opening_id) references public.accounting_inventory_openings(company_id,id) on delete cascade,
 foreign key(company_id,product_id) references public.products(company_id,id) on delete restrict,
 foreign key(company_id,location_id) references public.accounting_inventory_locations(company_id,id) on delete restrict
);
alter table public.accounting_inventory_openings enable row level security;
alter table public.accounting_inventory_opening_lines enable row level security;
drop policy if exists accounting_inventory_openings_finance_read on public.accounting_inventory_openings;
create policy accounting_inventory_openings_finance_read on public.accounting_inventory_openings for select to authenticated
using(public.is_company_member((select auth.uid()),company_id) and
 (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id) or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));
drop policy if exists accounting_inventory_opening_lines_finance_read on public.accounting_inventory_opening_lines;
create policy accounting_inventory_opening_lines_finance_read on public.accounting_inventory_opening_lines for select to authenticated
using(public.is_company_member((select auth.uid()),company_id) and
 (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id) or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));
grant select on public.accounting_inventory_openings,public.accounting_inventory_opening_lines to authenticated;

create or replace function public.accounting_create_inventory_location(
 p_company_id uuid,p_location_code text,p_location_name text,p_address jsonb default '{}'::jsonb,p_is_default boolean default false
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 if length(trim(coalesce(p_location_code,'')))=0 or length(trim(coalesce(p_location_name,'')))=0 then raise exception 'Location code and name are required'; end if;
 if p_is_default then
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':default-inventory-location',0));
  update public.accounting_inventory_locations set is_default=false where company_id=p_company_id;
 end if;
 insert into public.accounting_inventory_locations(company_id,location_code,location_name,address,is_default)
 values(p_company_id,trim(p_location_code),trim(p_location_name),coalesce(p_address,'{}'::jsonb),coalesce(p_is_default,false))
 returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'inventory_location.created','inventory_location',v_id,jsonb_build_object('default',p_is_default));
 return v_id;
end;
$$;
revoke all on function public.accounting_create_inventory_location(uuid,text,text,jsonb,boolean) from public,anon;
grant execute on function public.accounting_create_inventory_location(uuid,text,text,jsonb,boolean) to authenticated;

create or replace function public.accounting_create_bank_account(
 p_company_id uuid,p_account_name text,p_gl_account_id uuid,p_currency text default 'NGN',
 p_institution_name text default null,p_account_number_masked text default null,
 p_opening_balance numeric default 0,p_opening_balance_date date default null
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_id uuid; v_base text;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 select base_currency into v_base from public.accounting_settings where company_id=p_company_id;
 if upper(coalesce(p_currency,v_base))<>coalesce(v_base,'NGN') then raise exception 'Bank account currency must match company base currency'; end if;
 if length(trim(coalesce(p_account_name,'')))=0 or coalesce(p_opening_balance,0)<0 then raise exception 'Account name and non-negative opening balance are required'; end if;
 if not exists(select 1 from public.accounting_chart_of_accounts a where a.company_id=p_company_id and a.id=p_gl_account_id and a.is_active and a.account_type='asset') then
  raise exception 'Bank GL mapping must be an active asset account belonging to this company';
 end if;
 insert into public.accounting_bank_accounts(company_id,account_name,institution_name,account_number_masked,currency,gl_account_id,opening_balance,opening_balance_date,created_by)
 values(p_company_id,trim(p_account_name),p_institution_name,p_account_number_masked,upper(coalesce(p_currency,'NGN')),p_gl_account_id,
  coalesce(p_opening_balance,0),p_opening_balance_date,v_uid) returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'bank_account.created','bank_account',v_id,'{}'::jsonb);
 return v_id;
end;
$$;
revoke all on function public.accounting_create_bank_account(uuid,text,uuid,text,text,text,numeric,date) from public,anon;
grant execute on function public.accounting_create_bank_account(uuid,text,uuid,text,text,text,numeric,date) to authenticated;

create or replace function public.accounting_create_tax_code(
 p_company_id uuid,p_code text,p_name text,p_tax_type text,p_rate numeric,p_applies_to text,
 p_recoverable boolean default false,p_output_account_id uuid default null,p_input_account_id uuid default null,
 p_effective_from date default current_date,p_effective_to date default null
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 if length(trim(coalesce(p_code,'')))=0 or length(trim(coalesce(p_name,'')))=0 or p_rate<0 or p_rate>100 then raise exception 'Tax code, name and valid rate are required'; end if;
 if p_tax_type not in ('vat','withholding','income_tax','other') or p_applies_to not in ('sales','purchases','both') then raise exception 'Invalid tax type or application'; end if;
 if p_effective_to is not null and p_effective_to<p_effective_from then raise exception 'Tax code effective end must not precede start'; end if;
 if p_output_account_id is not null and not exists(select 1 from public.accounting_chart_of_accounts a where a.company_id=p_company_id and a.id=p_output_account_id and a.is_active and a.account_type='liability') then raise exception 'Output tax account must be an active liability account'; end if;
 if p_input_account_id is not null and not exists(select 1 from public.accounting_chart_of_accounts a where a.company_id=p_company_id and a.id=p_input_account_id and a.is_active and a.account_type='asset') then raise exception 'Input tax account must be an active asset account'; end if;
 insert into public.accounting_tax_codes(company_id,code,name,tax_type,rate,applies_to,recoverable,output_account_id,input_account_id,effective_from,effective_to)
 values(p_company_id,upper(trim(p_code)),trim(p_name),p_tax_type,p_rate,p_applies_to,coalesce(p_recoverable,false),p_output_account_id,p_input_account_id,p_effective_from,p_effective_to)
 returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'tax_code.created','tax_code',v_id,jsonb_build_object('code',p_code,'rate',p_rate));
 return v_id;
end;
$$;
revoke all on function public.accounting_create_tax_code(uuid,text,text,text,numeric,text,boolean,uuid,uuid,date,date) from public,anon;
grant execute on function public.accounting_create_tax_code(uuid,text,text,text,numeric,text,boolean,uuid,uuid,date,date) to authenticated;

create or replace function public.accounting_create_inventory_opening(
 p_company_id uuid,p_effective_date date,p_description text,p_lines jsonb
) returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_id uuid; v_base text; v_places smallint; v_line record; v_value numeric(20,4);
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select base_currency,decimal_places into v_base,v_places from public.accounting_settings where company_id=p_company_id;
 v_base:=coalesce(v_base,'NGN'); v_places:=coalesce(v_places,2);
 if p_effective_date is null or length(trim(coalesce(p_description,'')))<3 then raise exception 'Inventory opening date and description are required'; end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<1 or jsonb_array_length(p_lines)>500 then raise exception 'Inventory opening requires 1 to 500 lines'; end if;
 for v_line in select * from jsonb_to_recordset(p_lines) as x(product_id uuid,location_id uuid,quantity numeric,unit_cost numeric)
 loop
  if v_line.product_id is null or v_line.location_id is null or coalesce(v_line.quantity,0)<=0 or coalesce(v_line.unit_cost,-1)<0
   or round(v_line.quantity,v_places)<>v_line.quantity or round(v_line.unit_cost,v_places)<>v_line.unit_cost then raise exception 'Inventory opening contains invalid quantity or unit cost'; end if;
  if not exists(select 1 from public.products p where p.company_id=p_company_id and p.id=v_line.product_id and p.item_type='goods')
   or not exists(select 1 from public.accounting_inventory_locations l where l.company_id=p_company_id and l.id=v_line.location_id and l.is_active) then
   raise exception 'Inventory opening line product/location must belong to this company and be active';
  end if;
 end loop;
 if exists(select 1 from jsonb_to_recordset(p_lines) as x(product_id uuid,location_id uuid,quantity numeric,unit_cost numeric)
  group by product_id,location_id having count(*)>1) then raise exception 'Duplicate product/location lines are not allowed'; end if;
 insert into public.accounting_inventory_openings(company_id,effective_date,currency,description,created_by)
 values(p_company_id,p_effective_date,v_base,trim(p_description),v_uid) returning id into v_id;
 insert into public.accounting_inventory_opening_lines(company_id,opening_id,product_id,location_id,quantity,unit_cost,line_value)
 select p_company_id,v_id,x.product_id,x.location_id,x.quantity,x.unit_cost,round(x.quantity*x.unit_cost,v_places)
 from jsonb_to_recordset(p_lines) as x(product_id uuid,location_id uuid,quantity numeric,unit_cost numeric);
 perform private.accounting_audit(p_company_id,v_uid,'inventory_opening.created','inventory_opening',v_id,
  jsonb_build_object('line_count',jsonb_array_length(p_lines)));
 return v_id;
end;
$$;
revoke all on function public.accounting_create_inventory_opening(uuid,date,text,jsonb) from public,anon;
grant execute on function public.accounting_create_inventory_opening(uuid,date,text,jsonb) to authenticated;

create or replace function public.accounting_approve_inventory_opening(p_company_id uuid,p_opening_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_open public.accounting_inventory_openings%rowtype; v_separate boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_open from public.accounting_inventory_openings where company_id=p_company_id and id=p_opening_id for update;
 if not found or v_open.status<>'draft' then raise exception 'Only draft inventory openings can be approved'; end if;
 select coalesce(require_separate_approver,false) into v_separate from public.accounting_settings where company_id=p_company_id;
 if coalesce(v_separate,false) and v_open.created_by=v_uid then raise exception 'A different authorized user must approve this inventory opening'; end if;
 update public.accounting_inventory_openings set status='approved',approved_by=v_uid where id=p_opening_id;
 perform private.accounting_audit(p_company_id,v_uid,'inventory_opening.approved','inventory_opening',p_opening_id,'{}'::jsonb);
end;
$$;
revoke all on function public.accounting_approve_inventory_opening(uuid,uuid) from public,anon;
grant execute on function public.accounting_approve_inventory_opening(uuid,uuid) to authenticated;

create or replace function public.accounting_post_inventory_opening(p_company_id uuid,p_opening_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_open public.accounting_inventory_openings%rowtype; v_ctrl public.accounting_control_accounts%rowtype;
 v_period public.accounting_periods%rowtype; v_separate boolean; v_lines jsonb; v_total numeric; v_journal uuid; v_line record;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_open from public.accounting_inventory_openings where company_id=p_company_id and id=p_opening_id for update;
 if not found or v_open.status<>'approved' then raise exception 'Only approved inventory openings can be posted'; end if;
 select coalesce(require_separate_approver,false) into v_separate from public.accounting_settings where company_id=p_company_id;
 if coalesce(v_separate,false) and v_open.approved_by=v_uid then raise exception 'A different authorized user must post this inventory opening'; end if;
 select * into v_period from public.accounting_periods where company_id=p_company_id and v_open.effective_date between starts_on and ends_on and status='open' order by starts_on limit 1 for share;
 if not found then raise exception 'No open period contains inventory opening date'; end if;
 select * into v_ctrl from public.accounting_control_accounts where company_id=p_company_id;
 if not found or v_ctrl.inventory_asset_id is null or v_ctrl.opening_balance_equity_id is null then raise exception 'Configure Inventory Asset and Opening Balance Equity accounts'; end if;
 select sum(line_value) into v_total from public.accounting_inventory_opening_lines where company_id=p_company_id and opening_id=p_opening_id;
 if coalesce(v_total,0)<=0 then raise exception 'Inventory opening value must be greater than zero'; end if;
 for v_line in select * from public.accounting_inventory_opening_lines where company_id=p_company_id and opening_id=p_opening_id order by id
 loop
  perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||v_line.product_id::text||':'||v_line.location_id::text,0));
  insert into public.accounting_inventory_movements(company_id,product_id,location_id,movement_date,movement_type,quantity_in,quantity_out,unit_cost,source_module,source_record_id,reference,created_by)
  values(p_company_id,v_line.product_id,v_line.location_id,v_open.effective_date,'opening',v_line.quantity,0,v_line.unit_cost,'inventory_opening',p_opening_id,v_open.description,v_uid);
 end loop;
 v_lines:=jsonb_build_array(
  jsonb_build_object('account_id',v_ctrl.inventory_asset_id,'debit',v_total,'credit',0,'description','Inventory opening: '||v_open.description),
  jsonb_build_object('account_id',v_ctrl.opening_balance_equity_id,'debit',0,'credit',v_total,'description','Inventory opening equity')
 );
 v_journal:=private.accounting_create_posted_journal(p_company_id,v_open.effective_date,v_period.id,'Inventory opening: '||v_open.description,v_open.currency,v_lines,'inventory_opening',p_opening_id,v_uid,false);
 update public.accounting_inventory_openings set status='posted',journal_id=v_journal,posted_at=now() where id=p_opening_id;
 perform private.accounting_audit(p_company_id,v_uid,'inventory_opening.posted','inventory_opening',p_opening_id,jsonb_build_object('journal_id',v_journal,'value',v_total));
 return v_journal;
end;
$$;
revoke all on function public.accounting_post_inventory_opening(uuid,uuid) from public,anon;
grant execute on function public.accounting_post_inventory_opening(uuid,uuid) to authenticated;

create or replace function public.accounting_exclude_bank_transaction(p_company_id uuid,p_transaction_id uuid,p_reason text)
returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_tx public.accounting_bank_transactions%rowtype;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if length(trim(coalesce(p_reason,'')))<5 then raise exception 'A meaningful exclusion reason is required'; end if;
 select * into v_tx from public.accounting_bank_transactions where company_id=p_company_id and id=p_transaction_id for update;
 if not found or v_tx.status<>'unmatched' then raise exception 'Only unmatched bank transactions can be excluded'; end if;
 update public.accounting_bank_transactions set status='excluded' where id=p_transaction_id;
 perform private.accounting_audit(p_company_id,v_uid,'bank_transaction.excluded','bank_transaction',p_transaction_id,jsonb_build_object('reason',trim(p_reason)));
end;
$$;
revoke all on function public.accounting_exclude_bank_transaction(uuid,uuid,text) from public,anon;
grant execute on function public.accounting_exclude_bank_transaction(uuid,uuid,text) to authenticated;
;
