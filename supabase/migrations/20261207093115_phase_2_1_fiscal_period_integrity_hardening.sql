-- Phase 2.1: enforce fiscal-year and accounting-period integrity at the database boundary.
-- Advisory transaction locks serialize overlap checks for each tenant.
create or replace function private.accounting_guard_fiscal_year()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(new.company_id::text || ':accounting-fiscal-years', 0));

  if new.ends_on < new.starts_on then
    raise exception 'Fiscal year end must be on or after its start' using errcode='22007';
  end if;

  if exists (
    select 1
    from public.accounting_fiscal_years fy
    where fy.company_id = new.company_id
      and fy.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
      and daterange(fy.starts_on, fy.ends_on, '[]') && daterange(new.starts_on, new.ends_on, '[]')
  ) then
    raise exception 'Fiscal year overlaps an existing fiscal year' using errcode='23P01';
  end if;

  if exists (
    select 1
    from public.accounting_periods p
    where p.company_id = new.company_id
      and p.fiscal_year_id = new.id
      and (p.starts_on < new.starts_on or p.ends_on > new.ends_on)
  ) then
    raise exception 'Fiscal year dates cannot exclude an existing accounting period';
  end if;

  if new.status = 'closed' and exists (
    select 1 from public.accounting_periods p
    where p.company_id = new.company_id
      and p.fiscal_year_id = new.id
      and p.status <> 'closed'
  ) then
    raise exception 'All accounting periods must be closed before closing the fiscal year';
  end if;

  return new;
end;
$$;

create or replace function private.accounting_guard_period()
returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare v_fy public.accounting_fiscal_years%rowtype;
begin
  perform pg_advisory_xact_lock(hashtextextended(new.company_id::text || ':accounting-periods', 0));

  select * into v_fy
  from public.accounting_fiscal_years
  where id = new.fiscal_year_id and company_id = new.company_id
  for share;

  if not found then
    raise exception 'Fiscal year does not belong to this company';
  end if;

  if new.starts_on < v_fy.starts_on or new.ends_on > v_fy.ends_on or new.ends_on < new.starts_on then
    raise exception 'Accounting period dates must be contained within its fiscal year';
  end if;

  if new.status = 'open' and v_fy.status <> 'open' then
    raise exception 'A period cannot be opened under a closed fiscal year';
  end if;

  if exists (
    select 1
    from public.accounting_periods p
    where p.company_id = new.company_id
      and p.id <> coalesce(new.id, '00000000-0000-0000-0000-000000000000'::uuid)
      and daterange(p.starts_on, p.ends_on, '[]') && daterange(new.starts_on, new.ends_on, '[]')
  ) then
    raise exception 'Accounting period overlaps an existing period';
  end if;

  if tg_op = 'UPDATE' and (new.starts_on <> old.starts_on or new.ends_on <> old.ends_on)
     and exists (
       select 1 from public.accounting_journal_entries j
       where j.company_id = old.company_id and j.period_id = old.id
     ) then
    raise exception 'Accounting period dates cannot change after journals have been created';
  end if;

  return new;
end;
$$;

drop trigger if exists accounting_fiscal_year_integrity on public.accounting_fiscal_years;
create trigger accounting_fiscal_year_integrity
before insert or update of company_id, starts_on, ends_on, status
on public.accounting_fiscal_years
for each row execute function private.accounting_guard_fiscal_year();

drop trigger if exists accounting_period_integrity on public.accounting_periods;
create trigger accounting_period_integrity
before insert or update of company_id, fiscal_year_id, starts_on, ends_on, status
on public.accounting_periods
for each row execute function private.accounting_guard_period();

create unique index if not exists accounting_periods_company_fy_name_ci_uidx
  on public.accounting_periods (company_id, fiscal_year_id, lower(name));

create or replace function public.accounting_set_period_status(
  p_company_id uuid,
  p_period_id uuid,
  p_status text
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_uid uuid;
  v_period public.accounting_periods%rowtype;
  v_fy_status text;
begin
  v_uid := private.accounting_assert_access(p_company_id, true);

  if p_status not in ('open','closed','locked') then
    raise exception 'Invalid period status' using errcode='22023';
  end if;

  select * into v_period
  from public.accounting_periods
  where id = p_period_id and company_id = p_company_id
  for update;

  if not found then
    raise exception 'Period not found';
  end if;

  select status into v_fy_status
  from public.accounting_fiscal_years
  where id = v_period.fiscal_year_id and company_id = p_company_id
  for share;

  if p_status = 'open' and v_fy_status <> 'open' then
    raise exception 'A period cannot be opened under a closed fiscal year';
  end if;

  if p_status = 'closed' and exists (
    select 1 from public.accounting_journal_entries
    where company_id = p_company_id
      and period_id = p_period_id
      and status in ('draft','submitted','approved')
  ) then
    raise exception 'Resolve all draft, submitted or approved journals before closing this period';
  end if;

  update public.accounting_periods
  set status = p_status
  where id = p_period_id and company_id = p_company_id;

  perform private.accounting_audit(
    p_company_id, v_uid, 'period.status_changed', 'period', p_period_id,
    jsonb_build_object('from', v_period.status, 'to', p_status)
  );
end;
$$;

revoke all on function public.accounting_set_period_status(uuid,uuid,text) from public, anon;
grant execute on function public.accounting_set_period_status(uuid,uuid,text) to authenticated;

revoke all on function private.accounting_guard_fiscal_year() from public, anon, authenticated;
revoke all on function private.accounting_guard_period() from public, anon, authenticated;
;
