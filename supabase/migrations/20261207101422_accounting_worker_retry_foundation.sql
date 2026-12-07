
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create extension if not exists pgtap with schema extensions;

alter table public.accounting_invoice_posting_queue
 add column if not exists next_attempt_at timestamptz,
 add column if not exists max_attempts integer not null default 8;
alter table public.accounting_invoice_posting_queue drop constraint if exists accounting_invoice_posting_queue_status_check;
alter table public.accounting_invoice_posting_queue add constraint accounting_invoice_posting_queue_status_check
 check(status=any(array['queued','processing','posted','failed','skipped','dead_letter']));
create index if not exists accounting_invoice_posting_queue_due_idx
 on public.accounting_invoice_posting_queue(status,next_attempt_at,queued_at)
 where status in ('queued','failed');

create table if not exists private.accounting_worker_auth (
 id boolean primary key default true check(id),
 token_sha256 text not null,
 updated_at timestamptz not null default now()
);
revoke all on private.accounting_worker_auth from public,anon,authenticated,service_role;

create or replace function public.accounting_verify_worker_token(p_token text)
returns boolean language plpgsql security definer set search_path=''
as $$
declare v_expected text;
begin
 if coalesce(auth.jwt()->>'role','')<>'service_role' then return false; end if;
 select token_sha256 into v_expected from private.accounting_worker_auth where id=true;
 return v_expected is not null and extensions.encode(extensions.digest(coalesce(p_token,''),'sha256'),'hex')=v_expected;
end;
$$;
revoke all on function public.accounting_verify_worker_token(text) from public,anon,authenticated;
grant execute on function public.accounting_verify_worker_token(text) to service_role;
;
