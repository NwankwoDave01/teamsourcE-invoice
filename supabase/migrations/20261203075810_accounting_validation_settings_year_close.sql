
create or replace function private.accounting_validate_lines(p_company_id uuid,p_lines jsonb)
returns table(line_count integer,total_debit numeric,total_credit numeric)
language plpgsql security definer set search_path=pg_catalog,public
as $$
begin
 if p_lines is null or jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<2 then
   raise exception 'A journal requires at least two lines' using errcode='22023';
 end if;
 if jsonb_array_length(p_lines)>500 then raise exception 'Maximum 500 journal lines' using errcode='22023'; end if;
 if exists(select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
   where x.account_id is null or coalesce(x.debit,0)<0 or coalesce(x.credit,0)<0
   or (coalesce(x.debit,0)=0 and coalesce(x.credit,0)=0)
   or (coalesce(x.debit,0)>0 and coalesce(x.credit,0)>0)) then
   raise exception 'Each journal line must have a valid account and exactly one positive debit or credit' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
   left join public.accounting_chart_of_accounts a on a.id=x.account_id and a.company_id=p_company_id
   where a.id is null or not a.is_active or a.is_control_account or not a.allow_manual_posting) then
   raise exception 'Journal lines must reference active, manually postable accounts belonging to this company' using errcode='22023';
 end if;
 return query select count(*)::integer,sum(coalesce(x.debit,0)),sum(coalesce(x.credit,0))
 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric);
end $$;

create or replace function public.accounting_update_account(
 p_company_id uuid,p_account_id uuid,p_account_name text,p_account_subtype text default null,
 p_parent_account_id uuid default null,p_is_control_account boolean default false,
 p_allow_manual_posting boolean default true,p_description text default null,p_is_active boolean default true
) returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if p_parent_account_id=p_account_id then raise exception 'An account cannot be its own parent'; end if;
 if p_parent_account_id is not null and not exists(select 1 from public.accounting_chart_of_accounts where id=p_parent_account_id and company_id=p_company_id and is_active) then raise exception 'Parent account must be active and belong to this company'; end if;
 if p_parent_account_id is not null and exists(
   with recursive descendants(id) as (
     select p_account_id
     union all
     select a.id from public.accounting_chart_of_accounts a join descendants d on a.parent_account_id=d.id
     where a.company_id=p_company_id
   ) select 1 from descendants where id=p_parent_account_id
 ) then raise exception 'Account hierarchy cannot contain a cycle'; end if;
 update public.accounting_chart_of_accounts set account_name=trim(p_account_name),account_subtype=p_account_subtype,
 parent_account_id=p_parent_account_id,is_control_account=coalesce(p_is_control_account,false),
 allow_manual_posting=coalesce(p_allow_manual_posting,true),description=p_description,
 is_active=coalesce(p_is_active,true),updated_at=now()
 where id=p_account_id and company_id=p_company_id;
 if not found then raise exception 'Account not found'; end if;
 perform private.accounting_audit(p_company_id,v_uid,'account.updated','account',p_account_id,
   jsonb_build_object('name',p_account_name,'active',p_is_active));
end $$;

create or replace function public.accounting_update_settings(
 p_company_id uuid,p_base_currency text default 'NGN',p_decimal_places smallint default 2,
 p_require_separate_approver boolean default false
) returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 if p_base_currency !~ '^[A-Z]{3}$' or p_decimal_places not between 0 and 4 then raise exception 'Invalid accounting settings'; end if;
 insert into public.accounting_settings(company_id,base_currency,decimal_places,require_separate_approver,created_by,updated_by)
 values(p_company_id,p_base_currency,p_decimal_places,p_require_separate_approver,v_uid,v_uid)
 on conflict(company_id) do update set base_currency=excluded.base_currency,decimal_places=excluded.decimal_places,
 require_separate_approver=excluded.require_separate_approver,updated_by=v_uid,updated_at=now();
 perform private.accounting_audit(p_company_id,v_uid,'settings.updated','settings',p_company_id,
 jsonb_build_object('base_currency',p_base_currency,'decimal_places',p_decimal_places,'require_separate_approver',p_require_separate_approver));
end $$;

create or replace function public.accounting_close_fiscal_year(p_company_id uuid,p_fiscal_year_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_fy record;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 select * into v_fy from public.accounting_fiscal_years where id=p_fiscal_year_id and company_id=p_company_id for update;
 if not found or v_fy.status<>'open' then raise exception 'Open fiscal year not found'; end if;
 if exists(select 1 from public.accounting_periods where company_id=p_company_id and fiscal_year_id=p_fiscal_year_id and status<>'closed') then
   raise exception 'All accounting periods must be closed before closing the fiscal year';
 end if;
 if exists(select 1 from public.accounting_journal_entries j join public.accounting_periods p on p.id=j.period_id and p.company_id=j.company_id
   where j.company_id=p_company_id and p.fiscal_year_id=p_fiscal_year_id and j.status in ('draft','submitted','approved')) then
   raise exception 'Fiscal year has journals that are not yet posted, rejected or reversed';
 end if;
 update public.accounting_fiscal_years set status='closed' where id=p_fiscal_year_id and company_id=p_company_id;
 perform private.accounting_audit(p_company_id,v_uid,'fiscal_year.closed','fiscal_year',p_fiscal_year_id,'{}'::jsonb);
end $$;

revoke all on function public.accounting_update_settings(uuid,text,smallint,boolean) from public,anon;
revoke all on function public.accounting_close_fiscal_year(uuid,uuid) from public,anon;
grant execute on function public.accounting_update_settings(uuid,text,smallint,boolean) to authenticated;
grant execute on function public.accounting_close_fiscal_year(uuid,uuid) to authenticated;
;
