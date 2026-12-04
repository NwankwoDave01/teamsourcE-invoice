
create schema if not exists private;

-- Workflow supports an explicit rejection path; posted entries remain immutable.
alter table public.accounting_journal_entries
  drop constraint if exists accounting_journal_entries_status_check;
alter table public.accounting_journal_entries
  add constraint accounting_journal_entries_status_check
  check (status = any (array['draft','submitted','approved','rejected','posted','reversed']));

-- Ensure the reporting views are read-only to API roles.
revoke all on public.accounting_general_ledger, public.accounting_trial_balance from anon, authenticated;
grant select on public.accounting_general_ledger, public.accounting_trial_balance to authenticated;

create or replace function private.accounting_assert_access(p_company_id uuid, p_admin_only boolean default false)
returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_uid uuid := auth.uid();
begin
  if v_uid is null then raise exception 'Authentication required' using errcode='42501'; end if;
  if not public.is_company_member(v_uid,p_company_id) then
    raise exception 'Active company membership required' using errcode='42501';
  end if;
  if p_admin_only then
    if not public.has_role(v_uid,'company_admin'::public.app_role,p_company_id)
       and not public.has_role(v_uid,'super_admin'::public.app_role,null) then
      raise exception 'Company administrator permission required' using errcode='42501';
    end if;
  elsif not public.has_role(v_uid,'company_admin'::public.app_role,p_company_id)
       and not public.has_role(v_uid,'finance_officer'::public.app_role,p_company_id)
       and not public.has_role(v_uid,'super_admin'::public.app_role,null) then
    raise exception 'Accounting permission required' using errcode='42501';
  end if;
  return v_uid;
end;
$$;

create or replace function private.accounting_audit(
 p_company_id uuid,p_actor uuid,p_action text,p_entity_type text,p_entity_id uuid,p_details jsonb default '{}'::jsonb
) returns void language sql security definer set search_path=pg_catalog,public
as $$
 insert into public.accounting_audit_log(company_id,actor_id,action,entity_type,entity_id,details)
 values(p_company_id,p_actor,p_action,p_entity_type,p_entity_id,coalesce(p_details,'{}'::jsonb));
$$;

create or replace function private.accounting_validate_lines(p_company_id uuid,p_lines jsonb)
returns table(line_count integer,total_debit numeric,total_credit numeric)
language plpgsql security definer set search_path=pg_catalog,public
as $$
begin
 if jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) < 2 then
   raise exception 'A journal requires at least two lines' using errcode='22023';
 end if;
 if jsonb_array_length(p_lines) > 500 then raise exception 'Maximum 500 journal lines' using errcode='22023'; end if;
 if exists (
   select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
   where x.account_id is null or coalesce(x.debit,0)<0 or coalesce(x.credit,0)<0
      or (coalesce(x.debit,0)=0 and coalesce(x.credit,0)=0)
      or (coalesce(x.debit,0)>0 and coalesce(x.credit,0)>0)
 ) then raise exception 'Each journal line must have a valid account and exactly one positive debit or credit' using errcode='22023'; end if;
 if exists (
   select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
   left join public.accounting_chart_of_accounts a on a.id=x.account_id and a.company_id=p_company_id
   where a.id is null or not a.is_active or a.is_control_account or not a.allow_manual_posting
 ) then raise exception 'Journal lines must reference active, manually postable accounts belonging to this company' using errcode='22023'; end if;
 return query
 select count(*)::integer, sum(coalesce(x.debit,0)), sum(coalesce(x.credit,0))
 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric);
end;
$$;

create or replace function public.accounting_create_account(
 p_company_id uuid,p_account_code text,p_account_name text,p_account_type text,
 p_normal_balance text,p_account_subtype text default null,p_parent_account_id uuid default null,
 p_is_control_account boolean default false,p_allow_manual_posting boolean default true,p_description text default null
) returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if p_account_type not in ('asset','liability','equity','revenue','expense') then raise exception 'Invalid account type'; end if;
 if p_normal_balance not in ('debit','credit') then raise exception 'Invalid normal balance'; end if;
 if p_parent_account_id is not null and not exists(select 1 from public.accounting_chart_of_accounts where id=p_parent_account_id and company_id=p_company_id and is_active) then raise exception 'Parent account must be active and belong to this company'; end if;
 insert into public.accounting_chart_of_accounts(company_id,account_code,account_name,account_type,normal_balance,account_subtype,parent_account_id,is_control_account,allow_manual_posting,description,created_by)
 values(p_company_id,trim(p_account_code),trim(p_account_name),p_account_type,p_normal_balance,p_account_subtype,p_parent_account_id,coalesce(p_is_control_account,false),coalesce(p_allow_manual_posting,true),p_description,v_uid)
 returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'account.created','account',v_id,jsonb_build_object('code',p_account_code,'name',p_account_name));
 return v_id;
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
 if exists(select 1 from public.accounting_journal_lines l join public.accounting_journal_entries j on j.id=l.journal_entry_id where l.company_id=p_company_id and l.account_id=p_account_id and j.status in ('posted','reversed')) and not coalesce(p_is_active,true) then
   -- Deactivation is allowed; history remains intact and account is retained.
   null;
 end if;
 update public.accounting_chart_of_accounts
 set account_name=trim(p_account_name),account_subtype=p_account_subtype,parent_account_id=p_parent_account_id,
     is_control_account=coalesce(p_is_control_account,false),allow_manual_posting=coalesce(p_allow_manual_posting,true),
     description=p_description,is_active=coalesce(p_is_active,true),updated_at=now()
 where id=p_account_id and company_id=p_company_id;
 if not found then raise exception 'Account not found'; end if;
 perform private.accounting_audit(p_company_id,v_uid,'account.updated','account',p_account_id,jsonb_build_object('name',p_account_name,'active',p_is_active));
end $$;

create or replace function public.accounting_create_journal(
 p_company_id uuid,p_journal_date date,p_period_id uuid,p_description text,p_lines jsonb,
 p_reference text default null,p_currency text default 'NGN'
) returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_id uuid; v_no text; v_tot record; v_period record;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_period from public.accounting_periods where id=p_period_id and company_id=p_company_id for share;
 if not found or v_period.status<>'open' or p_journal_date not between v_period.starts_on and v_period.ends_on then raise exception 'Journal date must fall within an open accounting period'; end if;
 select * into v_tot from private.accounting_validate_lines(p_company_id,p_lines);
 if v_tot.total_debit<=0 or v_tot.total_debit<>v_tot.total_credit then raise exception 'Journal is not balanced: debit and credit totals must be equal and greater than zero'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_journal_date::text,0));
 v_no:='JE-'||to_char(p_journal_date,'YYYYMMDD')||'-'||lpad((select (count(*)+1)::text from public.accounting_journal_entries where company_id=p_company_id and journal_number like 'JE-'||to_char(p_journal_date,'YYYYMMDD')||'-%'),5,'0');
 insert into public.accounting_journal_entries(company_id,journal_number,journal_date,period_id,description,reference,currency,status,created_by)
 values(p_company_id,v_no,p_journal_date,p_period_id,trim(p_description),p_reference,upper(p_currency),'draft',v_uid) returning id into v_id;
 insert into public.accounting_journal_lines(company_id,journal_entry_id,line_number,account_id,description,debit,credit)
 select p_company_id,v_id,ordinality,x.account_id,x.description,coalesce(x.debit,0),coalesce(x.credit,0)
 from jsonb_to_recordset(p_lines) with ordinality as x(account_id uuid,description text,debit numeric,credit numeric,ordinality bigint);
 perform private.accounting_audit(p_company_id,v_uid,'journal.created','journal',v_id,jsonb_build_object('journal_number',v_no,'line_count',v_tot.line_count));
 return v_id;
end $$;

create or replace function public.accounting_update_draft_journal(
 p_company_id uuid,p_journal_id uuid,p_journal_date date,p_period_id uuid,p_description text,p_lines jsonb,p_reference text default null
) returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_period record; v_tot record;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_period from public.accounting_periods where id=p_period_id and company_id=p_company_id for share;
 if not found or v_period.status<>'open' or p_journal_date not between v_period.starts_on and v_period.ends_on then raise exception 'Journal date must fall within an open accounting period'; end if;
 select * into v_tot from private.accounting_validate_lines(p_company_id,p_lines);
 if v_tot.total_debit<=0 or v_tot.total_debit<>v_tot.total_credit then raise exception 'Journal is not balanced'; end if;
 perform 1 from public.accounting_journal_entries where id=p_journal_id and company_id=p_company_id and status='draft' for update;
 if not found then raise exception 'Only draft journals can be edited'; end if;
 update public.accounting_journal_entries set journal_date=p_journal_date,period_id=p_period_id,description=trim(p_description),reference=p_reference,updated_at=now() where id=p_journal_id and company_id=p_company_id;
 delete from public.accounting_journal_lines where journal_entry_id=p_journal_id and company_id=p_company_id;
 insert into public.accounting_journal_lines(company_id,journal_entry_id,line_number,account_id,description,debit,credit)
 select p_company_id,p_journal_id,ordinality,x.account_id,x.description,coalesce(x.debit,0),coalesce(x.credit,0)
 from jsonb_to_recordset(p_lines) with ordinality as x(account_id uuid,description text,debit numeric,credit numeric,ordinality bigint);
 perform private.accounting_audit(p_company_id,v_uid,'journal.updated','journal',p_journal_id,'{}'::jsonb);
end $$;

create or replace function public.accounting_submit_journal(p_company_id uuid,p_journal_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_j record; v_d numeric; v_c numeric; v_count integer;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_j from public.accounting_journal_entries where id=p_journal_id and company_id=p_company_id for update;
 if not found or v_j.status not in ('draft','rejected') then raise exception 'Only draft or rejected journals can be submitted'; end if;
 if not exists(select 1 from public.accounting_periods where id=v_j.period_id and company_id=p_company_id and status='open' and v_j.journal_date between starts_on and ends_on) then raise exception 'Accounting period is not open'; end if;
 select count(*),sum(debit),sum(credit) into v_count,v_d,v_c from public.accounting_journal_lines where company_id=p_company_id and journal_entry_id=p_journal_id;
 if v_count<2 or v_d<=0 or v_d<>v_c then raise exception 'Journal must contain at least two balanced lines'; end if;
 update public.accounting_journal_entries set status='submitted',submitted_by=v_uid,submitted_at=now(),approved_by=null,approved_at=null,updated_at=now() where id=p_journal_id;
 perform private.accounting_audit(p_company_id,v_uid,'journal.submitted','journal',p_journal_id,'{}'::jsonb);
end $$;

create or replace function public.accounting_approve_journal(p_company_id uuid,p_journal_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_j record; v_setting boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_j from public.accounting_journal_entries where id=p_journal_id and company_id=p_company_id for update;
 if not found or v_j.status<>'submitted' then raise exception 'Only submitted journals can be approved'; end if;
 select coalesce(require_separate_approver,false) into v_setting from public.accounting_settings where company_id=p_company_id;
 if coalesce(v_setting,false) and v_j.created_by=v_uid then raise exception 'A different authorized user must approve this journal'; end if;
 update public.accounting_journal_entries set status='approved',approved_by=v_uid,approved_at=now(),updated_at=now() where id=p_journal_id;
 perform private.accounting_audit(p_company_id,v_uid,'journal.approved','journal',p_journal_id,'{}'::jsonb);
end $$;

create or replace function public.accounting_reject_journal(p_company_id uuid,p_journal_id uuid,p_reason text)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if length(trim(coalesce(p_reason,'')))<3 then raise exception 'A rejection reason is required'; end if;
 update public.accounting_journal_entries set status='rejected',updated_at=now()
 where id=p_journal_id and company_id=p_company_id and status='submitted';
 if not found then raise exception 'Only submitted journals can be rejected'; end if;
 perform private.accounting_audit(p_company_id,v_uid,'journal.rejected','journal',p_journal_id,jsonb_build_object('reason',trim(p_reason)));
end $$;

create or replace function public.accounting_post_journal(p_company_id uuid,p_journal_id uuid)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_j record; v_d numeric; v_c numeric; v_n integer; v_setting boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_j from public.accounting_journal_entries where id=p_journal_id and company_id=p_company_id for update;
 if not found or v_j.status<>'approved' then raise exception 'Only approved journals can be posted'; end if;
 select * into v_j from public.accounting_journal_entries where id=p_journal_id and company_id=p_company_id;
 if not exists(select 1 from public.accounting_periods where id=v_j.period_id and company_id=p_company_id and status='open' and v_j.journal_date between starts_on and ends_on) then raise exception 'Cannot post into a closed or locked period'; end if;
 select count(*),sum(debit),sum(credit) into v_n,v_d,v_c from public.accounting_journal_lines where company_id=p_company_id and journal_entry_id=p_journal_id;
 if v_n<2 or v_d<=0 or v_d<>v_c then raise exception 'Journal is not balanced'; end if;
 select coalesce(require_separate_approver,false) into v_setting from public.accounting_settings where company_id=p_company_id;
 if coalesce(v_setting,false) and v_j.approved_by=v_uid then raise exception 'A different authorized user must post this journal'; end if;
 update public.accounting_journal_entries set status='posted',posted_by=v_uid,posted_at=now(),updated_at=now() where id=p_journal_id;
 perform private.accounting_audit(p_company_id,v_uid,'journal.posted','journal',p_journal_id,jsonb_build_object('debits',v_d,'credits',v_c));
end $$;

create or replace function public.accounting_reverse_journal(
 p_company_id uuid,p_journal_id uuid,p_reversal_date date,p_period_id uuid,p_reason text
) returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_orig record; v_period record; v_new uuid; v_no text;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_orig from public.accounting_journal_entries where id=p_journal_id and company_id=p_company_id for update;
 if not found or v_orig.status<>'posted' then raise exception 'Only posted journals can be reversed'; end if;
 if exists(select 1 from public.accounting_journal_entries where company_id=p_company_id and reversal_of_journal_id=p_journal_id) then raise exception 'This journal has already been reversed'; end if;
 if length(trim(coalesce(p_reason,'')))<3 then raise exception 'A reversal reason is required'; end if;
 select * into v_period from public.accounting_periods where id=p_period_id and company_id=p_company_id for share;
 if not found or v_period.status<>'open' or p_reversal_date not between v_period.starts_on and v_period.ends_on then raise exception 'Reversal date must fall within an open accounting period'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_reversal_date::text,0));
 v_no:='JER-'||to_char(p_reversal_date,'YYYYMMDD')||'-'||lpad((select (count(*)+1)::text from public.accounting_journal_entries where company_id=p_company_id and journal_number like 'JER-'||to_char(p_reversal_date,'YYYYMMDD')||'-%'),5,'0');
 insert into public.accounting_journal_entries(company_id,journal_number,journal_date,period_id,description,reference,currency,status,source_module,source_record_id,reversal_of_journal_id,created_by,submitted_by,submitted_at,approved_by,approved_at,posted_by,posted_at)
 values(p_company_id,v_no,p_reversal_date,p_period_id,'Reversal: '||v_orig.description,p_reason,v_orig.currency,'posted','accounting',p_journal_id,p_journal_id,v_uid,v_uid,now(),v_uid,now(),v_uid,now())
 returning id into v_new;
 insert into public.accounting_journal_lines(company_id,journal_entry_id,line_number,account_id,description,debit,credit)
 select company_id,v_new,line_number,account_id,'Reversal: '||coalesce(description,''),credit,debit
 from public.accounting_journal_lines where company_id=p_company_id and journal_entry_id=p_journal_id order by line_number;
 update public.accounting_journal_entries set status='reversed',updated_at=now() where id=p_journal_id;
 perform private.accounting_audit(p_company_id,v_uid,'journal.reversed','journal',p_journal_id,jsonb_build_object('reversal_journal_id',v_new,'reason',trim(p_reason)));
 perform private.accounting_audit(p_company_id,v_uid,'journal.reversal_posted','journal',v_new,jsonb_build_object('original_journal_id',p_journal_id));
 return v_new;
end $$;

create or replace function public.accounting_create_fiscal_year(
 p_company_id uuid,p_name text,p_starts_on date,p_ends_on date
) returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 if p_ends_on<p_starts_on then raise exception 'Fiscal year end must be on or after its start'; end if;
 if exists(select 1 from public.accounting_fiscal_years where company_id=p_company_id and daterange(starts_on,ends_on,'[]') && daterange(p_starts_on,p_ends_on,'[]')) then raise exception 'Fiscal year overlaps an existing fiscal year'; end if;
 insert into public.accounting_fiscal_years(company_id,name,starts_on,ends_on,created_by) values(p_company_id,trim(p_name),p_starts_on,p_ends_on,v_uid) returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'fiscal_year.created','fiscal_year',v_id,'{}'::jsonb);
 return v_id;
end $$;

create or replace function public.accounting_create_period(
 p_company_id uuid,p_fiscal_year_id uuid,p_name text,p_starts_on date,p_ends_on date
) returns uuid language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid; v_fy record; v_id uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 select * into v_fy from public.accounting_fiscal_years where id=p_fiscal_year_id and company_id=p_company_id and status='open' for share;
 if not found or p_starts_on<v_fy.starts_on or p_ends_on>v_fy.ends_on or p_ends_on<p_starts_on then raise exception 'Period dates must be contained within an open fiscal year'; end if;
 if exists(select 1 from public.accounting_periods where company_id=p_company_id and daterange(starts_on,ends_on,'[]') && daterange(p_starts_on,p_ends_on,'[]')) then raise exception 'Accounting period overlaps an existing period'; end if;
 insert into public.accounting_periods(company_id,fiscal_year_id,name,starts_on,ends_on,created_by) values(p_company_id,p_fiscal_year_id,trim(p_name),p_starts_on,p_ends_on,v_uid) returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'period.created','period',v_id,'{}'::jsonb);
 return v_id;
end $$;

create or replace function public.accounting_set_period_status(p_company_id uuid,p_period_id uuid,p_status text)
returns void language plpgsql security definer set search_path=pg_catalog,public
as $$
declare v_uid uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 if p_status not in ('open','closed','locked') then raise exception 'Invalid period status'; end if;
 update public.accounting_periods set status=p_status where id=p_period_id and company_id=p_company_id;
 if not found then raise exception 'Period not found'; end if;
 perform private.accounting_audit(p_company_id,v_uid,'period.status_changed','period',p_period_id,jsonb_build_object('status',p_status));
end $$;

-- No direct table writes: all mutations go through the validated RPC functions.
revoke insert, update, delete, truncate, references, trigger on
 public.accounting_settings,public.accounting_fiscal_years,public.accounting_periods,
 public.accounting_chart_of_accounts,public.accounting_journal_entries,public.accounting_journal_lines
 from anon,authenticated;
revoke all on public.accounting_audit_log from anon,authenticated;
grant select on public.accounting_audit_log to authenticated;

revoke all on function public.accounting_create_account(uuid,text,text,text,text,text,uuid,boolean,boolean,text) from public,anon;
revoke all on function public.accounting_update_account(uuid,uuid,text,text,uuid,boolean,boolean,text,boolean) from public,anon;
revoke all on function public.accounting_create_journal(uuid,date,uuid,text,jsonb,text,text) from public,anon;
revoke all on function public.accounting_update_draft_journal(uuid,uuid,date,uuid,text,jsonb,text) from public,anon;
revoke all on function public.accounting_submit_journal(uuid,uuid) from public,anon;
revoke all on function public.accounting_approve_journal(uuid,uuid) from public,anon;
revoke all on function public.accounting_reject_journal(uuid,uuid,text) from public,anon;
revoke all on function public.accounting_post_journal(uuid,uuid) from public,anon;
revoke all on function public.accounting_reverse_journal(uuid,uuid,date,uuid,text) from public,anon;
revoke all on function public.accounting_create_fiscal_year(uuid,text,date,date) from public,anon;
revoke all on function public.accounting_create_period(uuid,uuid,text,date,date) from public,anon;
revoke all on function public.accounting_set_period_status(uuid,uuid,text) from public,anon;

grant execute on function public.accounting_create_account(uuid,text,text,text,text,text,uuid,boolean,boolean,text) to authenticated;
grant execute on function public.accounting_update_account(uuid,uuid,text,text,uuid,boolean,boolean,text,boolean) to authenticated;
grant execute on function public.accounting_create_journal(uuid,date,uuid,text,jsonb,text,text) to authenticated;
grant execute on function public.accounting_update_draft_journal(uuid,uuid,date,uuid,text,jsonb,text) to authenticated;
grant execute on function public.accounting_submit_journal(uuid,uuid) to authenticated;
grant execute on function public.accounting_approve_journal(uuid,uuid) to authenticated;
grant execute on function public.accounting_reject_journal(uuid,uuid,text) to authenticated;
grant execute on function public.accounting_post_journal(uuid,uuid) to authenticated;
grant execute on function public.accounting_reverse_journal(uuid,uuid,date,uuid,text) to authenticated;
grant execute on function public.accounting_create_fiscal_year(uuid,text,date,date) to authenticated;
grant execute on function public.accounting_create_period(uuid,uuid,text,date,date) to authenticated;
grant execute on function public.accounting_set_period_status(uuid,uuid,text) to authenticated;

revoke all on schema private from anon,authenticated;
grant usage on schema private to postgres,service_role;
;
