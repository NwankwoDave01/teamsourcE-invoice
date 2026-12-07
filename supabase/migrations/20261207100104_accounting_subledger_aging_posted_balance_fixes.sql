
create or replace view public.accounting_receivables_aging
with (security_invoker=true)
as
select i.company_id,i.id invoice_id,i.number invoice_number,i.customer_id,i.customer_name,
 i.issue_date,i.due_date,i.currency,i.total,
 coalesce(sum(a.amount) filter(where p.status='confirmed'),0)::numeric(20,4) amount_paid,
 greatest(i.total-coalesce(sum(a.amount) filter(where p.status='confirmed'),0),0)::numeric(20,4) balance_due,
 case when current_date<=i.due_date then 'current'
  when current_date-i.due_date between 1 and 30 then '1-30'
  when current_date-i.due_date between 31 and 60 then '31-60'
  when current_date-i.due_date between 61 and 90 then '61-90'
  else '90+' end aging_bucket
from public.invoices i
join public.accounting_journal_entries j on j.company_id=i.company_id and j.source_module='invoice' and j.source_record_id=i.id and j.status in ('posted','reversed')
left join public.accounting_customer_payment_allocations a on a.company_id=i.company_id and a.invoice_id=i.id
left join public.accounting_customer_payments p on p.company_id=a.company_id and p.id=a.payment_id
where i.status::text in ('Signed','Confirmed') and i.invoice_type<>'380'
group by i.company_id,i.id,i.number,i.customer_id,i.customer_name,i.issue_date,i.due_date,i.currency,i.total;

create or replace view public.accounting_payables_aging
with (security_invoker=true)
as
select b.company_id,b.id bill_id,b.bill_number,b.vendor_id,v.vendor_name,b.bill_date,b.due_date,b.currency,b.total,
 coalesce(sum(a.amount) filter(where p.status='confirmed'),0)::numeric(20,4) amount_paid,
 greatest(b.total-coalesce(sum(a.amount) filter(where p.status='confirmed'),0),0)::numeric(20,4) balance_due,
 case when current_date<=b.due_date then 'current'
  when current_date-b.due_date between 1 and 30 then '1-30'
  when current_date-b.due_date between 31 and 60 then '31-60'
  when current_date-b.due_date between 61 and 90 then '61-90'
  else '90+' end aging_bucket
from public.accounting_vendor_bills b
join public.accounting_vendors v on v.company_id=b.company_id and v.id=b.vendor_id
join public.accounting_journal_entries j on j.company_id=b.company_id and j.source_module='vendor_bill' and j.source_record_id=b.id and j.status in ('posted','reversed')
left join public.accounting_vendor_payment_allocations a on a.company_id=b.company_id and a.bill_id=b.id
left join public.accounting_vendor_payments p on p.company_id=a.company_id and p.id=a.payment_id
where b.status in ('posted','partially_paid')
group by b.company_id,b.id,b.bill_number,b.vendor_id,v.vendor_name,b.bill_date,b.due_date,b.currency,b.total;

grant select on public.accounting_receivables_aging,public.accounting_payables_aging to authenticated;
;
