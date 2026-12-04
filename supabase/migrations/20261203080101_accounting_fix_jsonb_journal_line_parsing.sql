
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
 select p_company_id,v_id,e.ordinality::integer,(e.value->>'account_id')::uuid,e.value->>'description',
        coalesce((e.value->>'debit')::numeric,0),coalesce((e.value->>'credit')::numeric,0)
 from jsonb_array_elements(p_lines) with ordinality as e(value,ordinality);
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
 select p_company_id,p_journal_id,e.ordinality::integer,(e.value->>'account_id')::uuid,e.value->>'description',
        coalesce((e.value->>'debit')::numeric,0),coalesce((e.value->>'credit')::numeric,0)
 from jsonb_array_elements(p_lines) with ordinality as e(value,ordinality);
 perform private.accounting_audit(p_company_id,v_uid,'journal.updated','journal',p_journal_id,'{}'::jsonb);
end $$;
;
