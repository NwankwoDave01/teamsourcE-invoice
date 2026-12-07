
create extension if not exists pg_cron;
create extension if not exists pgtap with schema extensions;

create or replace function private.accounting_process_all_pending_invoices(p_limit_per_company integer default 25)
returns integer language plpgsql security definer set search_path=''
as $$
declare v_company uuid; v_processed integer:=0; v_before integer; v_after integer;
begin
 if current_user<>'postgres' then raise exception 'Internal scheduler execution only'; end if;
 if p_limit_per_company<1 or p_limit_per_company>100 then raise exception 'Batch size must be between 1 and 100'; end if;
 perform set_config('request.jwt.claims','{"role":"service_role"}',true);
 for v_company in
  select distinct q.company_id from public.accounting_invoice_posting_queue q
  where q.status in ('queued','failed') and q.attempts<q.max_attempts
   and (q.next_attempt_at is null or q.next_attempt_at<=now())
  order by q.company_id
 loop
  select count(*) into v_before from public.accounting_invoice_posting_queue q
   where q.company_id=v_company and q.status in ('queued','failed')
    and q.attempts<q.max_attempts and (q.next_attempt_at is null or q.next_attempt_at<=now());
  perform public.accounting_process_pending_invoice_postings(v_company,p_limit_per_company);
  select count(*) into v_after from public.accounting_invoice_posting_queue q
   where q.company_id=v_company and q.status in ('queued','failed')
    and q.attempts<q.max_attempts and (q.next_attempt_at is null or q.next_attempt_at<=now());
  v_processed:=v_processed+greatest(v_before-v_after,0);
 end loop;
 return v_processed;
end;
$$;
revoke all on function private.accounting_process_all_pending_invoices(integer) from public,anon,authenticated,service_role;

do $$
declare v_job bigint;
begin
 select jobid into v_job from cron.job where jobname='accounting-invoice-posting-worker';
 if v_job is not null then perform cron.unschedule(v_job); end if;
 perform cron.schedule('accounting-invoice-posting-worker','* * * * *',
  'select private.accounting_process_all_pending_invoices(25);');
end $$;
;
