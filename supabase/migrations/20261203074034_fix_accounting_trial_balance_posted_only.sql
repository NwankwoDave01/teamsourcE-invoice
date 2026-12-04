
create or replace view public.accounting_trial_balance
with (security_invoker = true) as
select
  a.company_id,
  a.id as account_id,
  a.account_code,
  a.account_name,
  a.account_type,
  a.normal_balance,
  coalesce(sum(jl.debit) filter (where je.id is not null),0)::numeric(20,4) as total_debits,
  coalesce(sum(jl.credit) filter (where je.id is not null),0)::numeric(20,4) as total_credits,
  coalesce(sum(jl.debit-jl.credit) filter (where je.id is not null),0)::numeric(20,4) as net_balance
from public.accounting_chart_of_accounts a
left join public.accounting_journal_lines jl
  on jl.company_id=a.company_id and jl.account_id=a.id
left join public.accounting_journal_entries je
  on je.company_id=jl.company_id and je.id=jl.journal_entry_id and je.status='posted'
where a.is_active=true
group by a.company_id,a.id,a.account_code,a.account_name,a.account_type,a.normal_balance;
;
