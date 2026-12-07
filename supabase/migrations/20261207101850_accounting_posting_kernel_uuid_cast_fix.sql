
create or replace function private.accounting_create_posted_journal(
 p_company_id uuid,p_journal_date date,p_period_id uuid,p_description text,p_currency text,p_lines jsonb,
 p_source_module text,p_source_record_id uuid,p_actor uuid,p_allow_closed_period boolean default false
) returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_period public.accounting_periods%rowtype; v_id uuid; v_number text;
 v_debit numeric(20,4); v_credit numeric(20,4); v_count integer;
begin
 if p_source_module is null or length(trim(p_source_module))=0 or p_source_record_id is null then
  raise exception 'A source module and source record are required' using errcode='22023';
 end if;
 if p_allow_closed_period and p_source_module<>'fiscal_year_close' then
  raise exception 'Closed-period posting is reserved for fiscal year closing' using errcode='42501';
 end if;
 select * into v_period from public.accounting_periods where company_id=p_company_id and id=p_period_id for share;
 if not found or p_journal_date not between v_period.starts_on and v_period.ends_on
  or (not p_allow_closed_period and v_period.status<>'open')
  or (p_allow_closed_period and v_period.status not in ('open','closed')) then
  raise exception 'Journal date must fall within an eligible accounting period' using errcode='22023';
 end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines)<2 or jsonb_array_length(p_lines)>500 then
  raise exception 'A posted journal requires between 2 and 500 lines' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
  where x.account_id is null or coalesce(x.debit,0)<0 or coalesce(x.credit,0)<0
   or (coalesce(x.debit,0)=0 and coalesce(x.credit,0)=0)
   or (coalesce(x.debit,0)>0 and coalesce(x.credit,0)>0)) then
  raise exception 'Each journal line must have one positive debit or credit' using errcode='22023';
 end if;
 if exists(select 1 from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric)
  left join public.accounting_chart_of_accounts a on a.company_id=p_company_id and a.id=x.account_id
  where a.id is null or not a.is_active) then
  raise exception 'Journal contains an inactive or foreign-company account' using errcode='22023';
 end if;
 select count(*)::integer,sum(coalesce(x.debit,0)),sum(coalesce(x.credit,0))
 into v_count,v_debit,v_credit from jsonb_to_recordset(p_lines) as x(account_id uuid,debit numeric,credit numeric);
 if v_count<2 or v_debit<=0 or v_debit<>v_credit then raise exception 'Journal is not balanced' using errcode='23514'; end if;
 select id into v_id from public.accounting_journal_entries
 where company_id=p_company_id and source_module=p_source_module and source_record_id=p_source_record_id;
 if v_id is not null then return v_id; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_journal_date::text,0));
 select id into v_id from public.accounting_journal_entries
 where company_id=p_company_id and source_module=p_source_module and source_record_id=p_source_record_id;
 if v_id is not null then return v_id; end if;
 v_number:='JE-'||to_char(p_journal_date,'YYYYMMDD')||'-'||lpad((
  select (count(*)+1)::text from public.accounting_journal_entries
  where company_id=p_company_id and journal_number like 'JE-'||to_char(p_journal_date,'YYYYMMDD')||'-%'
 ),5,'0');
 insert into public.accounting_journal_entries(company_id,journal_number,journal_date,period_id,description,reference,currency,status,
  source_module,source_record_id,created_by)
 values(p_company_id,v_number,p_journal_date,p_period_id,left(trim(p_description),2000),
  p_source_module||':'||p_source_record_id::text,upper(p_currency),'draft',p_source_module,p_source_record_id,p_actor)
 returning id into v_id;
 insert into public.accounting_journal_lines(company_id,journal_entry_id,line_number,account_id,description,debit,credit)
 select p_company_id,v_id,e.ordinality::integer,(e.value->>'account_id')::uuid,
  nullif(e.value->>'description',''),coalesce((e.value->>'debit')::numeric,0),coalesce((e.value->>'credit')::numeric,0)
 from jsonb_array_elements(p_lines) with ordinality as e(value,ordinality);
 update public.accounting_journal_entries set status='posted',submitted_by=p_actor,submitted_at=now(),
  approved_by=p_actor,approved_at=now(),posted_by=p_actor,posted_at=now(),updated_at=now()
 where id=v_id and company_id=p_company_id;
 perform private.accounting_audit(p_company_id,p_actor,'journal.auto_posted','journal',v_id,
  jsonb_build_object('source_module',p_source_module,'source_record_id',p_source_record_id,
   'debits',v_debit,'credits',v_credit,'line_count',v_count));
 return v_id;
end;
$$;
revoke all on function private.accounting_create_posted_journal(uuid,date,uuid,text,text,jsonb,text,uuid,uuid,boolean) from public,anon,authenticated;
;
