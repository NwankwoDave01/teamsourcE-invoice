
create or replace view public.accounting_general_ledger
with (security_invoker=true) as
select jl.id as journal_line_id,jl.company_id,je.id as journal_entry_id,je.journal_number,
 je.journal_date,je.description as journal_description,je.reference,je.currency,je.status,
 a.id as account_id,a.account_code,a.account_name,jl.line_number,jl.description as line_description,
 jl.debit,jl.credit,
 sum(jl.debit-jl.credit) over(partition by jl.company_id,a.id
 order by je.journal_date,je.created_at,je.id,jl.line_number
 rows between unbounded preceding and current row) as running_balance
from public.accounting_journal_lines jl
join public.accounting_journal_entries je on je.company_id=jl.company_id and je.id=jl.journal_entry_id
join public.accounting_chart_of_accounts a on a.company_id=jl.company_id and a.id=jl.account_id
where je.status in ('posted','reversed');

create or replace view public.accounting_trial_balance
with (security_invoker=true) as
select a.company_id,a.id as account_id,a.account_code,a.account_name,a.account_type,a.normal_balance,
 coalesce(sum(jl.debit) filter(where je.id is not null),0)::numeric(20,4) as total_debits,
 coalesce(sum(jl.credit) filter(where je.id is not null),0)::numeric(20,4) as total_credits,
 coalesce(sum(jl.debit-jl.credit) filter(where je.id is not null),0)::numeric(20,4) as net_balance
from public.accounting_chart_of_accounts a
left join public.accounting_journal_lines jl on jl.company_id=a.company_id and jl.account_id=a.id
left join public.accounting_journal_entries je on je.company_id=jl.company_id and je.id=jl.journal_entry_id and je.status in ('posted','reversed')
where a.is_active=true
group by a.company_id,a.id,a.account_code,a.account_name,a.account_type,a.normal_balance;

revoke all on public.accounting_general_ledger,public.accounting_trial_balance from anon,authenticated;
grant select on public.accounting_general_ledger,public.accounting_trial_balance to authenticated;
;
