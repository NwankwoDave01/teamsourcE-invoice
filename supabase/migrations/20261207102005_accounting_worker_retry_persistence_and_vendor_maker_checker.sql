
create or replace function public.accounting_process_pending_invoice_postings(p_company_id uuid,p_limit integer default 25)
returns table(invoice_id uuid,status text,journal_id uuid,error text)
language plpgsql security definer set search_path=''
as $$
declare v_row record; v_journal uuid; v_error text;
begin
 if auth.uid() is null and coalesce(auth.jwt()->>'role','')='service_role' then null;
 else perform private.accounting_assert_access(p_company_id,false); end if;
 if p_limit<1 or p_limit>100 then raise exception 'Batch size must be between 1 and 100'; end if;
 for v_row in
  select q.invoice_id from public.accounting_invoice_posting_queue q
  where q.company_id=p_company_id and q.status in ('queued','failed')
    and q.attempts<q.max_attempts and (q.next_attempt_at is null or q.next_attempt_at<=now())
  order by q.queued_at limit p_limit for update skip locked
 loop
  begin
   update public.accounting_invoice_posting_queue set status='processing',updated_at=now()
    where company_id=p_company_id and invoice_id=v_row.invoice_id;
   v_journal:=public.accounting_process_invoice(p_company_id,v_row.invoice_id);
   invoice_id:=v_row.invoice_id; status:='posted'; journal_id:=v_journal; error:=null; return next;
  exception when others then
   v_error:=left(sqlerrm,1000);
   update public.accounting_invoice_posting_queue
   set attempts=attempts+1,
       status=case when attempts+1>=max_attempts then 'dead_letter' else 'failed' end,
       next_attempt_at=case when attempts+1>=max_attempts then null
         else now()+make_interval(mins=>least(60,power(2,least(attempts,6))::integer)) end,
       last_error=v_error,updated_at=now()
   where company_id=p_company_id and invoice_id=v_row.invoice_id;
   select q.status into status from public.accounting_invoice_posting_queue q
    where q.company_id=p_company_id and q.invoice_id=v_row.invoice_id;
   invoice_id:=v_row.invoice_id; journal_id:=null; error:=v_error; return next;
  end;
 end loop;
end;
$$;
revoke all on function public.accounting_process_pending_invoice_postings(uuid,integer) from public,anon;
grant execute on function public.accounting_process_pending_invoice_postings(uuid,integer) to authenticated,service_role;

create or replace function public.accounting_confirm_vendor_payment(p_company_id uuid,p_payment_id uuid)
returns uuid language plpgsql security definer set search_path=''
as $$
declare
 v_uid uuid; v_payment public.accounting_vendor_payments%rowtype; v_ctrl public.accounting_control_accounts%rowtype;
 v_bank public.accounting_bank_accounts%rowtype; v_period public.accounting_periods%rowtype;
 v_alloc numeric; v_lines jsonb; v_journal uuid; v_bill record; v_separate boolean;
begin
 v_uid:=private.accounting_assert_access(p_company_id,false);
 select * into v_payment from public.accounting_vendor_payments where company_id=p_company_id and id=p_payment_id for update;
 if not found then raise exception 'Vendor payment not found'; end if;
 if v_payment.status='confirmed' and v_payment.journal_id is not null then return v_payment.journal_id; end if;
 if v_payment.status<>'draft' then raise exception 'Only draft vendor payments can be confirmed'; end if;
 select coalesce(sum(amount),0) into v_alloc from public.accounting_vendor_payment_allocations where company_id=p_company_id and payment_id=p_payment_id;
 if v_alloc<>v_payment.amount then raise exception 'Allocate the full payment amount to posted vendor bills before confirmation'; end if;
 for v_bill in select b.id,b.vendor_id,b.currency,b.status from public.accounting_vendor_payment_allocations a
  join public.accounting_vendor_bills b on b.company_id=a.company_id and b.id=a.bill_id
  where a.company_id=p_company_id and a.payment_id=p_payment_id
 loop
  if v_bill.vendor_id<>v_payment.vendor_id or v_bill.currency<>v_payment.currency or v_bill.status not in ('posted','partially_paid','paid') then
   raise exception 'Payment allocations include an invalid vendor bill';
  end if;
 end loop;
 select coalesce(require_separate_approver,false) into v_separate from public.accounting_settings where company_id=p_company_id;
 if coalesce(v_separate,false) and v_payment.created_by=v_uid then raise exception 'A different authorized user must confirm this vendor payment'; end if;
 select * into v_bank from public.accounting_bank_accounts where company_id=p_company_id and id=v_payment.bank_account_id and is_active;
 select * into v_ctrl from public.accounting_control_accounts where company_id=p_company_id;
 if not found or v_ctrl.accounts_payable_id is null or v_bank.id is null then raise exception 'Configure Accounts Payable and active bank account'; end if;
 select * into v_period from public.accounting_periods where company_id=p_company_id and v_payment.payment_date between starts_on and ends_on and status='open' order by starts_on limit 1 for share;
 if not found then raise exception 'No open period contains the payment date'; end if;
 v_lines:=jsonb_build_array(
  jsonb_build_object('account_id',v_ctrl.accounts_payable_id,'debit',v_payment.amount,'credit',0,'description','Accounts payable payment'),
  jsonb_build_object('account_id',v_bank.gl_account_id,'debit',0,'credit',v_payment.amount,'description','Vendor payment '||v_payment.payment_number)
 );
 v_journal:=private.accounting_create_posted_journal(p_company_id,v_payment.payment_date,v_period.id,
  'Vendor payment: '||v_payment.payment_number,v_payment.currency,v_lines,'vendor_payment',p_payment_id,v_uid,false);
 update public.accounting_vendor_payments set status='confirmed',confirmed_by=v_uid,confirmed_at=now(),journal_id=v_journal,updated_at=now() where id=p_payment_id;
 update public.accounting_vendor_bills b set status=case
  when coalesce((select sum(a.amount) from public.accounting_vendor_payment_allocations a
   join public.accounting_vendor_payments p on p.company_id=a.company_id and p.id=a.payment_id
   where a.company_id=p_company_id and a.bill_id=b.id and p.status='confirmed'),0)>=b.total then 'paid'
  else 'partially_paid' end,updated_at=now()
 where b.company_id=p_company_id and b.id in
  (select bill_id from public.accounting_vendor_payment_allocations where company_id=p_company_id and payment_id=p_payment_id);
 perform private.accounting_audit(p_company_id,v_uid,'vendor_payment.confirmed','vendor_payment',p_payment_id,jsonb_build_object('journal_id',v_journal));
 return v_journal;
end;
$$;
revoke all on function public.accounting_confirm_vendor_payment(uuid,uuid) from public,anon;
grant execute on function public.accounting_confirm_vendor_payment(uuid,uuid) to authenticated;
;
