
drop index if exists public.accounting_bank_transactions_reconciliation_idx;

create or replace function public.accounting_import_bank_transactions(p_company_id uuid,p_bank_account_id uuid,p_rows jsonb)
returns integer language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_row record; v_inserted integer:=0; v_count integer; v_external_id text;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows)>5000 then raise exception 'Import requires a JSON array of at most 5000 rows'; end if;
 if not exists(select 1 from public.accounting_bank_accounts where company_id=p_company_id and id=p_bank_account_id and is_active) then raise exception 'Active bank account not found'; end if;
 for v_row in select * from jsonb_to_recordset(p_rows) as x(transaction_date date,value_date date,description text,reference text,debit numeric,credit numeric,external_id text)
 loop
  if v_row.transaction_date is null or length(trim(coalesce(v_row.description,'')))=0 or coalesce(v_row.debit,0)<0 or coalesce(v_row.credit,0)<0
   or ((coalesce(v_row.debit,0)>0)::integer+(coalesce(v_row.credit,0)>0)::integer)<>1 then
   raise exception 'Bank import contains an invalid transaction row';
  end if;
  v_external_id:=coalesce(nullif(trim(v_row.external_id),''),
   md5(concat_ws('|',v_row.transaction_date::text,coalesce(v_row.value_date::text,''),trim(v_row.description),
      coalesce(trim(v_row.reference),''),coalesce(v_row.debit,0)::text,coalesce(v_row.credit,0)::text)));
  insert into public.accounting_bank_transactions(company_id,bank_account_id,transaction_date,value_date,description,reference,debit,credit,source,external_id)
  values(p_company_id,p_bank_account_id,v_row.transaction_date,v_row.value_date,trim(v_row.description),v_row.reference,
   coalesce(v_row.debit,0),coalesce(v_row.credit,0),'csv_import',v_external_id)
  on conflict(company_id,bank_account_id,external_id) do nothing;
  get diagnostics v_count=row_count;
  v_inserted:=v_inserted+v_count;
 end loop;
 perform private.accounting_audit(p_company_id,v_uid,'bank_transactions.imported','bank_account',p_bank_account_id,jsonb_build_object('inserted_count',v_inserted));
 return v_inserted;
end;
$$;
revoke all on function public.accounting_import_bank_transactions(uuid,uuid,jsonb) from public,anon;
grant execute on function public.accounting_import_bank_transactions(uuid,uuid,jsonb) to authenticated;

create or replace function public.accounting_create_bank_reconciliation(
 p_company_id uuid,p_bank_account_id uuid,p_statement_start date,p_statement_end date,
 p_opening_balance numeric,p_closing_balance numeric
) returns uuid language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_id uuid; v_last public.accounting_bank_reconciliations%rowtype;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 if p_statement_end<p_statement_start then raise exception 'Statement end date must not precede start date'; end if;
 if not exists(select 1 from public.accounting_bank_accounts where company_id=p_company_id and id=p_bank_account_id and is_active) then raise exception 'Active bank account not found'; end if;
 perform pg_advisory_xact_lock(hashtextextended(p_company_id::text||':'||p_bank_account_id::text||':bank-reconciliation',0));
 if exists(select 1 from public.accounting_bank_reconciliations
  where company_id=p_company_id and bank_account_id=p_bank_account_id and status in ('draft','completed')
   and daterange(statement_start,statement_end,'[]') && daterange(p_statement_start,p_statement_end,'[]')) then
  raise exception 'Statement dates overlap an existing draft or completed reconciliation';
 end if;
 select * into v_last from public.accounting_bank_reconciliations
 where company_id=p_company_id and bank_account_id=p_bank_account_id and status='completed'
  and statement_end<p_statement_start order by statement_end desc limit 1;
 if found and abs(v_last.statement_closing_balance-p_opening_balance)>0.01 then
  raise exception 'Statement opening balance must equal the previous completed statement closing balance (%)',v_last.statement_closing_balance;
 end if;
 insert into public.accounting_bank_reconciliations(company_id,bank_account_id,statement_start,statement_end,statement_opening_balance,statement_closing_balance,created_by)
 values(p_company_id,p_bank_account_id,p_statement_start,p_statement_end,p_opening_balance,p_closing_balance,v_uid) returning id into v_id;
 perform private.accounting_audit(p_company_id,v_uid,'bank_reconciliation.created','bank_reconciliation',v_id,'{}'::jsonb);
 return v_id;
end;
$$;
revoke all on function public.accounting_create_bank_reconciliation(uuid,uuid,date,date,numeric,numeric) from public,anon;
grant execute on function public.accounting_create_bank_reconciliation(uuid,uuid,date,date,numeric,numeric) to authenticated;

create or replace view public.accounting_invoice_balances
with (security_invoker=true)
as
select i.company_id,i.id invoice_id,i.number invoice_number,i.customer_id,i.customer_name,
 i.issue_date,i.currency,i.total invoice_total,
 coalesce(sum(a.amount) filter(where p.status='confirmed'),0)::numeric(20,4) paid_amount,
 (i.total-coalesce(sum(a.amount) filter(where p.status='confirmed'),0))::numeric(20,4) outstanding_amount,
 case when coalesce(sum(a.amount) filter(where p.status='confirmed'),0)>=i.total then 'paid'
      when coalesce(sum(a.amount) filter(where p.status='confirmed'),0)>0 then 'partially_paid'
      else 'unpaid' end payment_status
from public.invoices i
left join public.accounting_customer_payment_allocations a on a.company_id=i.company_id and a.invoice_id=i.id
left join public.accounting_customer_payments p on p.company_id=a.company_id and p.id=a.payment_id
where i.status::text in ('Signed','Confirmed')
group by i.company_id,i.id,i.number,i.customer_id,i.customer_name,i.issue_date,i.currency,i.total;

grant select on public.accounting_invoice_balances to authenticated;
;
