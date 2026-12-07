
-- Optimize tenant read policies for newly introduced accounting ledgers.
do $$
declare t text;
begin
 foreach t in array array['accounting_vendors','accounting_vendor_bills','accounting_vendor_bill_lines','accounting_customer_payments','accounting_customer_payment_allocations','accounting_vendor_payments','accounting_vendor_payment_allocations','accounting_bank_accounts','accounting_bank_transactions','accounting_bank_reconciliations','accounting_tax_codes','accounting_opening_balances','accounting_opening_balance_lines','accounting_inventory_locations','accounting_inventory_movements'] loop
  execute format('drop policy if exists %I on public.%I',t||'_finance_read',t);
  execute format('create policy %I on public.%I for select to authenticated using (public.is_company_member((select auth.uid()),company_id) and (public.has_role((select auth.uid()),''company_admin''::public.app_role,company_id) or public.has_role((select auth.uid()),''finance_officer''::public.app_role,company_id)))',t||'_finance_read',t);
 end loop;
end $$;

-- General ledger remains sourced from posted journal lines only.
create or replace view public.accounting_account_balances
with (security_invoker=true) as
select l.company_id, l.account_id, a.account_code, a.account_name, a.account_type, a.account_subtype, a.normal_balance,
       coalesce(sum(l.debit),0)::numeric(20,4) as total_debits,
       coalesce(sum(l.credit),0)::numeric(20,4) as total_credits,
       case when a.normal_balance='debit' then coalesce(sum(l.debit-l.credit),0)
            else coalesce(sum(l.credit-l.debit),0) end::numeric(20,4) as balance
from public.accounting_journal_lines l
join public.accounting_journal_entries j on j.id=l.journal_entry_id and j.company_id=l.company_id
join public.accounting_chart_of_accounts a on a.id=l.account_id and a.company_id=l.company_id
where j.status in ('posted','reversed')
group by l.company_id,l.account_id,a.account_code,a.account_name,a.account_type,a.account_subtype,a.normal_balance;

create or replace view public.accounting_profit_and_loss
with (security_invoker=true) as
select company_id, account_id, account_code, account_name, account_type, account_subtype, total_debits,total_credits,
       case when account_type='revenue' then total_credits-total_debits else total_debits-total_credits end::numeric(20,4) as period_amount
from public.accounting_account_balances
where account_type in ('revenue','expense');

create or replace view public.accounting_balance_sheet
with (security_invoker=true) as
select company_id, account_id, account_code, account_name, account_type, account_subtype,total_debits,total_credits,
       case when normal_balance='debit' then total_debits-total_credits else total_credits-total_debits end::numeric(20,4) as balance
from public.accounting_account_balances
where account_type in ('asset','liability','equity');

create or replace view public.accounting_receivables_aging
with (security_invoker=true) as
select i.company_id,i.id invoice_id,i.number invoice_number,i.customer_id,i.customer_name,i.issue_date,i.due_date,i.currency,i.total,
       coalesce(sum(a.amount),0)::numeric(20,4) as amount_paid,
       greatest(i.total-coalesce(sum(a.amount),0),0)::numeric(20,4) as balance_due,
       case when current_date<=i.due_date then 'current'
            when current_date-i.due_date between 1 and 30 then '1-30'
            when current_date-i.due_date between 31 and 60 then '31-60'
            when current_date-i.due_date between 61 and 90 then '61-90' else '90+' end as aging_bucket
from public.invoices i
left join public.accounting_customer_payment_allocations a on a.invoice_id=i.id and a.company_id=i.company_id
left join public.accounting_customer_payments p on p.id=a.payment_id and p.company_id=a.company_id and p.status='confirmed'
where i.status in ('Ready','Submitted','Validated','Signed','Confirmed')
group by i.company_id,i.id,i.number,i.customer_id,i.customer_name,i.issue_date,i.due_date,i.currency,i.total;

create or replace view public.accounting_payables_aging
with (security_invoker=true) as
select b.company_id,b.id bill_id,b.bill_number,b.vendor_id,v.vendor_name,b.bill_date,b.due_date,b.currency,b.total,
       coalesce(sum(a.amount),0)::numeric(20,4) as amount_paid,
       greatest(b.total-coalesce(sum(a.amount),0),0)::numeric(20,4) as balance_due,
       case when current_date<=b.due_date then 'current'
            when current_date-b.due_date between 1 and 30 then '1-30'
            when current_date-b.due_date between 31 and 60 then '31-60'
            when current_date-b.due_date between 61 and 90 then '61-90' else '90+' end as aging_bucket
from public.accounting_vendor_bills b
join public.accounting_vendors v on v.id=b.vendor_id and v.company_id=b.company_id
left join public.accounting_vendor_payment_allocations a on a.bill_id=b.id and a.company_id=b.company_id
left join public.accounting_vendor_payments p on p.id=a.payment_id and p.company_id=a.company_id and p.status='confirmed'
where b.status in ('posted','partially_paid','approved')
group by b.company_id,b.id,b.bill_number,b.vendor_id,v.vendor_name,b.bill_date,b.due_date,b.currency,b.total;

create or replace view public.accounting_inventory_on_hand
with (security_invoker=true) as
select m.company_id,m.product_id,p.sku,p.name product_name,m.location_id,loc.location_name,
       sum(m.quantity_in-m.quantity_out)::numeric(20,4) as quantity_on_hand,
       case when sum(m.quantity_in-m.quantity_out)=0 then 0
            else sum((m.quantity_in-m.quantity_out)*m.unit_cost)/sum(m.quantity_in-m.quantity_out) end::numeric(20,4) as weighted_average_cost
from public.accounting_inventory_movements m
join public.products p on p.id=m.product_id and p.company_id=m.company_id
join public.accounting_inventory_locations loc on loc.id=m.location_id and loc.company_id=m.company_id
group by m.company_id,m.product_id,p.sku,p.name,m.location_id,loc.location_name;

grant select on public.accounting_account_balances,public.accounting_profit_and_loss,public.accounting_balance_sheet,
 public.accounting_receivables_aging,public.accounting_payables_aging,public.accounting_inventory_on_hand to authenticated;

-- Reports are read-only and only visible to authorized finance roles via underlying security-invoker policies.
;
