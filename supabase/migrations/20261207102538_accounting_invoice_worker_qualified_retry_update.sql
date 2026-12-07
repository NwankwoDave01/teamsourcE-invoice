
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
   update public.accounting_invoice_posting_queue q set status='processing',updated_at=now()
    where q.company_id=p_company_id and q.invoice_id=v_row.invoice_id;
   v_journal:=public.accounting_process_invoice(p_company_id,v_row.invoice_id);
   invoice_id:=v_row.invoice_id; status:='posted'; journal_id:=v_journal; error:=null; return next;
  exception when others then
   v_error:=left(sqlerrm,1000);
   select q.attempts,q.status into v_attempts,v_status from public.accounting_invoice_posting_queue q
    where q.company_id=p_company_id and q.invoice_id=v_row.invoice_id for update;
   if v_attempts=v_row.attempts then
    update public.accounting_invoice_posting_queue q
    set attempts=q.attempts+1,
        status=case when q.attempts+1>=q.max_attempts then 'dead_letter' else 'failed' end,
        next_attempt_at=case when q.attempts+1>=q.max_attempts then null
          else now()+make_interval(mins=>least(60,power(2,least(q.attempts,6))::integer)) end,
        last_error=v_error,updated_at=now()
    where q.company_id=p_company_id and q.invoice_id=v_row.invoice_id
    returning q.status into v_status;
   end if;
   invoice_id:=v_row.invoice_id; status:=v_status; journal_id:=null; error:=v_error; return next;
  end;
 end loop;
end;
$$;
revoke all on function public.accounting_process_pending_invoice_postings(uuid,integer) from public,anon;
grant execute on function public.accounting_process_pending_invoice_postings(uuid,integer) to authenticated,service_role;
;
