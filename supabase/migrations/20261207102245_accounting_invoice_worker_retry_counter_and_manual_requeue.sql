
create or replace function public.accounting_process_pending_invoice_postings(p_company_id uuid,p_limit integer default 25)
returns table(invoice_id uuid,status text,journal_id uuid,error text)
language plpgsql security definer set search_path=''
as $$
declare v_row record; v_journal uuid; v_error text; v_attempts integer; v_status text;
begin
 if auth.uid() is null and coalesce(auth.jwt()->>'role','')='service_role' then null;
 else perform private.accounting_assert_access(p_company_id,false); end if;
 if p_limit<1 or p_limit>100 then raise exception 'Batch size must be between 1 and 100'; end if;
 for v_row in
  select q.invoice_id,q.attempts from public.accounting_invoice_posting_queue q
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
   select q.attempts,q.status into v_attempts,v_status from public.accounting_invoice_posting_queue q
    where q.company_id=p_company_id and q.invoice_id=v_row.invoice_id for update;
   -- accounting_process_invoice already records its own failure; only record a failure here
   -- if it did not advance the attempt counter.
   if v_attempts=v_row.attempts then
    update public.accounting_invoice_posting_queue
    set attempts=attempts+1,
        status=case when attempts+1>=max_attempts then 'dead_letter' else 'failed' end,
        next_attempt_at=case when attempts+1>=max_attempts then null
          else now()+make_interval(mins=>least(60,power(2,least(attempts,6))::integer)) end,
        last_error=v_error,updated_at=now()
    where company_id=p_company_id and invoice_id=v_row.invoice_id
    returning accounting_invoice_posting_queue.status into v_status;
   end if;
   invoice_id:=v_row.invoice_id; status:=v_status; journal_id:=null; error:=v_error; return next;
  end;
 end loop;
end;
$$;
revoke all on function public.accounting_process_pending_invoice_postings(uuid,integer) from public,anon;
grant execute on function public.accounting_process_pending_invoice_postings(uuid,integer) to authenticated,service_role;

create or replace function public.accounting_retry_invoice_posting(p_company_id uuid,p_invoice_id uuid)
returns void language plpgsql security definer set search_path=''
as $$
declare v_uid uuid; v_queue public.accounting_invoice_posting_queue%rowtype;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 select * into v_queue from public.accounting_invoice_posting_queue
 where company_id=p_company_id and invoice_id=p_invoice_id for update;
 if not found then raise exception 'Invoice posting queue entry not found'; end if;
 if v_queue.status not in ('failed','dead_letter') then raise exception 'Only failed or dead-lettered invoice postings can be manually retried'; end if;
 if exists(select 1 from public.accounting_journal_entries where company_id=p_company_id and source_module='invoice' and source_record_id=p_invoice_id) then
  raise exception 'Invoice already has a ledger journal; reconcile the queue entry instead of retrying';
 end if;
 update public.accounting_invoice_posting_queue
 set status='queued',attempts=0,max_attempts=8,next_attempt_at=null,last_error=null,updated_at=now()
 where company_id=p_company_id and invoice_id=p_invoice_id;
 perform private.accounting_audit(p_company_id,v_uid,'invoice_posting.manually_requeued','invoice',p_invoice_id,
  jsonb_build_object('previous_status',v_queue.status,'previous_attempts',v_queue.attempts));
end;
$$;
revoke all on function public.accounting_retry_invoice_posting(uuid,uuid) from public,anon;
grant execute on function public.accounting_retry_invoice_posting(uuid,uuid) to authenticated;
;
