-- TS-Flow CRM Phase 2: company-scoped sales pipelines, deals and stage history.
-- Apply only after reviewing the matching frontend branch and confirming the migration diff.

begin;

create table if not exists public.crm_pipelines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null,
  description text,
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_pipelines_name_nonempty check (length(btrim(name)) between 2 and 100),
  constraint crm_pipelines_company_id_id_key unique (company_id, id)
);

create unique index if not exists crm_pipelines_one_active_default_per_company
  on public.crm_pipelines(company_id)
  where is_default and is_active;
create unique index if not exists crm_pipelines_company_name_ci_key
  on public.crm_pipelines(company_id, lower(name));

create table if not exists public.crm_pipeline_stages (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  pipeline_id uuid not null,
  name text not null,
  position integer not null,
  probability numeric(5,2) not null default 0,
  is_won boolean not null default false,
  is_lost boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_pipeline_stages_pipeline_company_fkey
    foreign key (company_id, pipeline_id)
    references public.crm_pipelines(company_id, id) on delete cascade,
  constraint crm_pipeline_stages_company_id_id_key unique (company_id, id),
  constraint crm_pipeline_stages_company_pipeline_id_key unique (company_id, pipeline_id, id),
  constraint crm_pipeline_stages_name_nonempty check (length(btrim(name)) between 1 and 80),
  constraint crm_pipeline_stages_probability_range check (probability between 0 and 100),
  constraint crm_pipeline_stages_position_positive check (position > 0),
  constraint crm_pipeline_stages_one_terminal_kind check (not (is_won and is_lost)),
  constraint crm_pipeline_stages_won_probability check (not is_won or probability = 100),
  constraint crm_pipeline_stages_lost_probability check (not is_lost or probability = 0)
);

create unique index if not exists crm_pipeline_stages_position_key
  on public.crm_pipeline_stages(company_id, pipeline_id, position);
create unique index if not exists crm_pipeline_stages_company_name_ci_key
  on public.crm_pipeline_stages(company_id, pipeline_id, lower(name));
create unique index if not exists crm_pipeline_stages_one_won_key
  on public.crm_pipeline_stages(company_id, pipeline_id) where is_won and is_active;
create unique index if not exists crm_pipeline_stages_one_lost_key
  on public.crm_pipeline_stages(company_id, pipeline_id) where is_lost and is_active;

-- Supports an account-safe contact FK on a deal (contact must belong to its selected account).
create unique index if not exists crm_contacts_company_account_id_key
  on public.crm_contacts(company_id, customer_id, id);

create table if not exists public.crm_deals (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  pipeline_id uuid not null,
  stage_id uuid not null,
  account_id uuid not null,
  contact_id uuid,
  title text not null,
  description text,
  amount numeric(18,2) not null default 0,
  currency text not null default 'NGN',
  owner_id uuid not null references auth.users(id) on delete restrict,
  expected_close_date date,
  created_by uuid references auth.users(id) on delete set null default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint crm_deals_pipeline_company_fkey
    foreign key (company_id, pipeline_id)
    references public.crm_pipelines(company_id, id) on delete restrict,
  constraint crm_deals_stage_pipeline_company_fkey
    foreign key (company_id, pipeline_id, stage_id)
    references public.crm_pipeline_stages(company_id, pipeline_id, id) on delete restrict,
  constraint crm_deals_account_company_fkey
    foreign key (company_id, account_id)
    references public.customers(company_id, id) on delete restrict,
  constraint crm_deals_contact_account_company_fkey
    foreign key (company_id, account_id, contact_id)
    references public.crm_contacts(company_id, customer_id, id) on delete restrict,
  constraint crm_deals_company_id_id_key unique (company_id, id),
  constraint crm_deals_title_nonempty check (length(btrim(title)) between 2 and 180),
  constraint crm_deals_amount_nonnegative check (amount >= 0),
  constraint crm_deals_currency_iso check (currency ~ '^[A-Z]{3}$')
);

create index if not exists crm_deals_company_pipeline_stage_idx
  on public.crm_deals(company_id, pipeline_id, stage_id);
create index if not exists crm_deals_company_account_idx
  on public.crm_deals(company_id, account_id);
create index if not exists crm_deals_company_owner_idx
  on public.crm_deals(company_id, owner_id);
create index if not exists crm_deals_company_close_date_idx
  on public.crm_deals(company_id, expected_close_date)
  where expected_close_date is not null;

create table if not exists public.crm_deal_stage_history (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  deal_id uuid not null,
  from_stage_id uuid,
  to_stage_id uuid not null,
  changed_by uuid references auth.users(id) on delete set null default auth.uid(),
  change_reason text,
  changed_at timestamptz not null default now(),
  constraint crm_deal_stage_history_deal_company_fkey
    foreign key (company_id, deal_id)
    references public.crm_deals(company_id, id) on delete cascade,
  constraint crm_deal_stage_history_from_stage_fkey
    foreign key (company_id, from_stage_id)
    references public.crm_pipeline_stages(company_id, id) on delete restrict,
  constraint crm_deal_stage_history_to_stage_fkey
    foreign key (company_id, to_stage_id)
    references public.crm_pipeline_stages(company_id, id) on delete restrict
);
create index if not exists crm_deal_stage_history_timeline_idx
  on public.crm_deal_stage_history(company_id, deal_id, changed_at desc);

create or replace function public.crm_touch_deal_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

create or replace function public.crm_ensure_default_pipeline(_company_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  _pipeline_id uuid;
begin
  insert into public.crm_pipelines (company_id, name, description, is_default, is_active, created_by)
  values (_company_id, 'Sales Pipeline', 'Default sales pipeline', true, true, null)
  on conflict (company_id) where is_default and is_active do nothing;

  select p.id into _pipeline_id
  from public.crm_pipelines p
  where p.company_id = _company_id and p.is_default and p.is_active
  order by p.created_at
  limit 1;

  if _pipeline_id is null then
    return;
  end if;

  insert into public.crm_pipeline_stages
    (company_id, pipeline_id, name, position, probability, is_won, is_lost)
  values
    (_company_id, _pipeline_id, 'Qualification', 1, 10, false, false),
    (_company_id, _pipeline_id, 'Needs Analysis', 2, 30, false, false),
    (_company_id, _pipeline_id, 'Proposal', 3, 60, false, false),
    (_company_id, _pipeline_id, 'Negotiation', 4, 80, false, false),
    (_company_id, _pipeline_id, 'Closed Won', 5, 100, true, false),
    (_company_id, _pipeline_id, 'Closed Lost', 6, 0, false, true)
  on conflict (company_id, pipeline_id, position) do nothing;
end;
$$;

create or replace function public.crm_seed_company_sales_pipeline()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform public.crm_ensure_default_pipeline(new.id);
  return new;
end;
$$;

drop trigger if exists trg_crm_seed_company_sales_pipeline on public.companies;
create trigger trg_crm_seed_company_sales_pipeline
after insert on public.companies
for each row execute function public.crm_seed_company_sales_pipeline();

-- Backfill the default pipeline for every existing tenant. Existing CRM/accounting data is untouched.
do $$
declare
  _company record;
begin
  for _company in select c.id from public.companies c loop
    perform public.crm_ensure_default_pipeline(_company.id);
  end loop;
end;
$$;

create or replace function public.crm_can_read_deal(_company_id uuid, _owner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    public.crm_is_company_admin(_company_id)
    or public.crm_is_finance_officer(_company_id)
    or (_owner_id = auth.uid() and public.crm_is_staff_user(_company_id))
  );
$$;

create or replace function public.crm_can_manage_deal(_company_id uuid, _owner_id uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select auth.uid() is not null and (
    public.crm_is_company_admin(_company_id)
    or (_owner_id = auth.uid() and public.crm_is_staff_user(_company_id))
  );
$$;

create or replace function public.crm_create_pipeline(p_company_id uuid, p_name text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  _pipeline_id uuid;
  _name text := btrim(coalesce(p_name, ''));
begin
  if auth.uid() is null
    or not private.current_authenticated_session_is_active(auth.uid())
    or (private.user_mfa_needs_aal2(auth.uid()) and coalesce(auth.jwt() ->> 'aal', '') <> 'aal2') then
    raise exception 'An active MFA-verified session is required.' using errcode = '42501';
  end if;
  if not public.crm_is_company_admin(p_company_id) then
    raise exception 'Only a company administrator can create a sales pipeline.' using errcode = '42501';
  end if;
  if length(_name) < 2 or length(_name) > 100 then
    raise exception 'Pipeline name must contain between 2 and 100 characters.' using errcode = '22023';
  end if;

  insert into public.crm_pipelines(company_id, name, is_default, is_active, created_by)
  values (p_company_id, _name, false, true, auth.uid())
  returning id into _pipeline_id;

  insert into public.crm_pipeline_stages(company_id, pipeline_id, name, position, probability, is_won, is_lost)
  values
    (p_company_id, _pipeline_id, 'Qualification', 1, 10, false, false),
    (p_company_id, _pipeline_id, 'Needs Analysis', 2, 30, false, false),
    (p_company_id, _pipeline_id, 'Proposal', 3, 60, false, false),
    (p_company_id, _pipeline_id, 'Negotiation', 4, 80, false, false),
    (p_company_id, _pipeline_id, 'Closed Won', 5, 100, true, false),
    (p_company_id, _pipeline_id, 'Closed Lost', 6, 0, false, true);

  return _pipeline_id;
end;
$$;

create or replace function public.crm_set_default_pipeline(p_pipeline_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  _company_id uuid;
begin
  if auth.uid() is null
    or not private.current_authenticated_session_is_active(auth.uid())
    or (private.user_mfa_needs_aal2(auth.uid()) and coalesce(auth.jwt() ->> 'aal', '') <> 'aal2') then
    raise exception 'An active MFA-verified session is required.' using errcode = '42501';
  end if;

  select p.company_id into _company_id
  from public.crm_pipelines p
  where p.id = p_pipeline_id and p.is_active
  for update;
  if _company_id is null or not public.crm_is_company_admin(_company_id) then
    raise exception 'Pipeline not found or not authorized.' using errcode = '42501';
  end if;

  update public.crm_pipelines set is_default = false, updated_at = now()
  where company_id = _company_id and is_default and id <> p_pipeline_id;
  update public.crm_pipelines set is_default = true, updated_at = now()
  where company_id = _company_id and id = p_pipeline_id;
end;
$$;

create or replace function public.crm_reorder_pipeline_stages(p_pipeline_id uuid, p_stage_ids uuid[])
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  _company_id uuid;
  _stage_count integer;
  _offset integer;
  _item record;
begin
  if auth.uid() is null
    or not private.current_authenticated_session_is_active(auth.uid())
    or (private.user_mfa_needs_aal2(auth.uid()) and coalesce(auth.jwt() ->> 'aal', '') <> 'aal2') then
    raise exception 'An active MFA-verified session is required.' using errcode = '42501';
  end if;

  select p.company_id into _company_id
  from public.crm_pipelines p
  where p.id = p_pipeline_id and p.is_active
  for update;
  if _company_id is null or not public.crm_is_company_admin(_company_id) then
    raise exception 'Pipeline not found or not authorized.' using errcode = '42501';
  end if;

  select count(*) into _stage_count
  from public.crm_pipeline_stages s
  where s.company_id = _company_id and s.pipeline_id = p_pipeline_id and s.is_active;

  if coalesce(array_length(p_stage_ids, 1), 0) <> _stage_count
    or (select count(distinct x.stage_id) from unnest(p_stage_ids) as x(stage_id)) <> _stage_count
    or exists (
      select 1 from unnest(p_stage_ids) as x(stage_id)
      where not exists (
        select 1 from public.crm_pipeline_stages s
        where s.id = x.stage_id and s.company_id = _company_id
          and s.pipeline_id = p_pipeline_id and s.is_active
      )
    ) then
    raise exception 'The submitted order must contain every active stage in this pipeline exactly once.' using errcode = '22023';
  end if;

  select coalesce(max(s.position), 0) + _stage_count + 1 into _offset
  from public.crm_pipeline_stages s
  where s.company_id = _company_id and s.pipeline_id = p_pipeline_id;

  update public.crm_pipeline_stages s
  set position = s.position + _offset, updated_at = now()
  where s.company_id = _company_id and s.pipeline_id = p_pipeline_id;

  for _item in
    select x.stage_id, x.ordinality
    from unnest(p_stage_ids) with ordinality as x(stage_id, ordinality)
  loop
    update public.crm_pipeline_stages s
    set position = _item.ordinality, updated_at = now()
    where s.id = _item.stage_id and s.company_id = _company_id and s.pipeline_id = p_pipeline_id;
  end loop;
end;
$$;

create or replace function public.crm_move_deal_stage(
  p_deal_id uuid,
  p_stage_id uuid,
  p_change_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  _deal public.crm_deals%rowtype;
  _target public.crm_pipeline_stages%rowtype;
  _reason text := nullif(btrim(coalesce(p_change_reason, '')), '');
begin
  if auth.uid() is null
    or not private.current_authenticated_session_is_active(auth.uid())
    or (private.user_mfa_needs_aal2(auth.uid()) and coalesce(auth.jwt() ->> 'aal', '') <> 'aal2') then
    raise exception 'An active MFA-verified session is required.' using errcode = '42501';
  end if;

  select d.* into _deal
  from public.crm_deals d
  where d.id = p_deal_id
  for update;
  if not found or not public.crm_can_manage_deal(_deal.company_id, _deal.owner_id) then
    raise exception 'Deal not found or not authorized.' using errcode = '42501';
  end if;

  select s.* into _target
  from public.crm_pipeline_stages s
  where s.id = p_stage_id
    and s.company_id = _deal.company_id
    and s.pipeline_id = _deal.pipeline_id
    and s.is_active;
  if not found then
    raise exception 'The selected stage is not active in this deal pipeline.' using errcode = '22023';
  end if;

  if _deal.stage_id = _target.id then
    return jsonb_build_object('deal_id', _deal.id, 'stage_id', _target.id, 'unchanged', true);
  end if;
  if _reason is not null and length(_reason) > 2000 then
    raise exception 'Stage change reason cannot exceed 2000 characters.' using errcode = '22023';
  end if;
  if _target.is_lost and (_reason is null or length(_reason) < 3) then
    raise exception 'A loss reason of at least 3 characters is required.' using errcode = '22023';
  end if;

  -- The trigger reads this transaction-local value so the reason is written in
  -- the same immutable history row as the stage transition.
  perform set_config('tsflow.crm_deal_stage_change_reason', coalesce(_reason, ''), true);

  update public.crm_deals
  set stage_id = _target.id, updated_at = now()
  where id = _deal.id;

  return jsonb_build_object('deal_id', _deal.id, 'from_stage_id', _deal.stage_id, 'stage_id', _target.id, 'is_won', _target.is_won, 'is_lost', _target.is_lost);
end;
$$;

create or replace function public.crm_record_deal_stage_history()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  _reason text := nullif(btrim(coalesce(current_setting('tsflow.crm_deal_stage_change_reason', true), '')), '');
begin
  if tg_op = 'INSERT' then
    insert into public.crm_deal_stage_history(company_id, deal_id, from_stage_id, to_stage_id, changed_by, change_reason)
    values (new.company_id, new.id, null, new.stage_id, auth.uid(), 'Deal created');
  elsif old.stage_id is distinct from new.stage_id then
    insert into public.crm_deal_stage_history(company_id, deal_id, from_stage_id, to_stage_id, changed_by, change_reason)
    values (new.company_id, new.id, old.stage_id, new.stage_id, auth.uid(), _reason);
  end if;
  -- Treat the reason as a one-shot value inside this transaction.
  perform set_config('tsflow.crm_deal_stage_change_reason', '', true);
  return new;
end;
$$;

drop trigger if exists trg_crm_deals_touch_updated_at on public.crm_deals;
create trigger trg_crm_deals_touch_updated_at before update on public.crm_deals
for each row execute function public.crm_touch_deal_updated_at();
drop trigger if exists trg_crm_pipelines_touch_updated_at on public.crm_pipelines;
create trigger trg_crm_pipelines_touch_updated_at before update on public.crm_pipelines
for each row execute function public.crm_touch_deal_updated_at();
drop trigger if exists trg_crm_pipeline_stages_touch_updated_at on public.crm_pipeline_stages;
create trigger trg_crm_pipeline_stages_touch_updated_at before update on public.crm_pipeline_stages
for each row execute function public.crm_touch_deal_updated_at();
drop trigger if exists trg_crm_deals_stage_history on public.crm_deals;
create trigger trg_crm_deals_stage_history
after insert or update of stage_id on public.crm_deals
for each row execute function public.crm_record_deal_stage_history();

alter table public.crm_pipelines enable row level security;
alter table public.crm_pipeline_stages enable row level security;
alter table public.crm_deals enable row level security;
alter table public.crm_deal_stage_history enable row level security;

-- Restrictive MFA / active-session gate mirrors the existing CRM tables.
do $$
declare
  _table text;
begin
  foreach _table in array array['crm_pipelines','crm_pipeline_stages','crm_deals','crm_deal_stage_history'] loop
    execute format('drop policy if exists tsflow_mfa_aal2_gate on public.%I', _table);
    execute format(
      'create policy tsflow_mfa_aal2_gate on public.%I as restrictive for all to authenticated using (private.current_authenticated_session_is_active(auth.uid()) and (not private.user_mfa_needs_aal2(auth.uid()) or (auth.jwt() ->> ''aal'') = ''aal2'')) with check (private.current_authenticated_session_is_active(auth.uid()) and (not private.user_mfa_needs_aal2(auth.uid()) or (auth.jwt() ->> ''aal'') = ''aal2''))',
      _table
    );
  end loop;
end;
$$;

-- Pipeline metadata is visible to CRM roles; only company admins can configure it.
drop policy if exists crm_pipelines_select_roles on public.crm_pipelines;
create policy crm_pipelines_select_roles on public.crm_pipelines
for select to authenticated
using (public.crm_is_company_admin(company_id) or public.crm_is_finance_officer(company_id) or public.crm_is_staff_user(company_id));
drop policy if exists crm_pipelines_admin_insert on public.crm_pipelines;
create policy crm_pipelines_admin_insert on public.crm_pipelines
for insert to authenticated with check (created_by = auth.uid() and public.crm_is_company_admin(company_id));
drop policy if exists crm_pipelines_admin_update on public.crm_pipelines;
create policy crm_pipelines_admin_update on public.crm_pipelines
for update to authenticated using (public.crm_is_company_admin(company_id)) with check (public.crm_is_company_admin(company_id));
drop policy if exists crm_pipeline_stages_select_roles on public.crm_pipeline_stages;
create policy crm_pipeline_stages_select_roles on public.crm_pipeline_stages
for select to authenticated
using (public.crm_is_company_admin(company_id) or public.crm_is_finance_officer(company_id) or public.crm_is_staff_user(company_id));
drop policy if exists crm_pipeline_stages_admin_insert on public.crm_pipeline_stages;
create policy crm_pipeline_stages_admin_insert on public.crm_pipeline_stages
for insert to authenticated with check (public.crm_is_company_admin(company_id));
drop policy if exists crm_pipeline_stages_admin_update on public.crm_pipeline_stages;
create policy crm_pipeline_stages_admin_update on public.crm_pipeline_stages
for update to authenticated using (public.crm_is_company_admin(company_id)) with check (public.crm_is_company_admin(company_id));
drop policy if exists crm_deals_select_roles on public.crm_deals;
create policy crm_deals_select_roles on public.crm_deals
for select to authenticated
using (public.crm_can_read_deal(company_id, owner_id));
drop policy if exists crm_deals_insert_roles on public.crm_deals;
create policy crm_deals_insert_roles on public.crm_deals
for insert to authenticated
with check (
  created_by = auth.uid()
  and public.crm_can_manage_deal(company_id, owner_id)
  and exists (
    select 1
    from public.company_members m
    join public.user_roles ur on ur.company_id = m.company_id and ur.user_id = m.user_id
    where m.company_id = crm_deals.company_id and m.user_id = crm_deals.owner_id
      and m.status = 'Active' and ur.role in ('company_admin'::public.app_role, 'staff_user'::public.app_role)
  )
  and exists (select 1 from public.crm_pipelines p where p.id = crm_deals.pipeline_id and p.company_id = crm_deals.company_id and p.is_active)
  and exists (select 1 from public.crm_pipeline_stages s where s.id = crm_deals.stage_id and s.pipeline_id = crm_deals.pipeline_id and s.company_id = crm_deals.company_id and s.is_active and not s.is_won and not s.is_lost)
  and exists (select 1 from public.customers c where c.id = crm_deals.account_id and c.company_id = crm_deals.company_id)
  and (crm_deals.contact_id is null or exists (select 1 from public.crm_contacts c where c.id = crm_deals.contact_id and c.company_id = crm_deals.company_id and c.customer_id = crm_deals.account_id and c.is_active))
);
drop policy if exists crm_deals_update_roles on public.crm_deals;
create policy crm_deals_update_roles on public.crm_deals
for update to authenticated
using (public.crm_can_manage_deal(company_id, owner_id))
with check (
  public.crm_can_manage_deal(company_id, owner_id)
  and exists (
    select 1
    from public.company_members m
    join public.user_roles ur on ur.company_id = m.company_id and ur.user_id = m.user_id
    where m.company_id = crm_deals.company_id and m.user_id = crm_deals.owner_id
      and m.status = 'Active' and ur.role in ('company_admin'::public.app_role, 'staff_user'::public.app_role)
  )
  and exists (select 1 from public.customers c where c.id = crm_deals.account_id and c.company_id = crm_deals.company_id)
  and (crm_deals.contact_id is null or exists (select 1 from public.crm_contacts c where c.id = crm_deals.contact_id and c.company_id = crm_deals.company_id and c.customer_id = crm_deals.account_id and c.is_active))
);

drop policy if exists crm_deal_stage_history_select_roles on public.crm_deal_stage_history;
create policy crm_deal_stage_history_select_roles on public.crm_deal_stage_history
for select to authenticated
using (
  exists (
    select 1 from public.crm_deals d
    where d.id = crm_deal_stage_history.deal_id
      and d.company_id = crm_deal_stage_history.company_id
      and public.crm_can_read_deal(d.company_id, d.owner_id)
  )
);

-- Do not expose stage_id or pipeline_id for direct updates. Stage transitions must use the audited RPC.
revoke all on public.crm_pipelines, public.crm_pipeline_stages, public.crm_deals, public.crm_deal_stage_history from anon;
revoke all on public.crm_pipelines, public.crm_pipeline_stages, public.crm_deal_stage_history, public.crm_deals from authenticated;
grant select on public.crm_pipelines to authenticated;
grant update (name, description, is_active) on public.crm_pipelines to authenticated;
grant select on public.crm_pipeline_stages to authenticated;
grant insert (company_id, pipeline_id, name, position, probability, is_won, is_lost, is_active)
  on public.crm_pipeline_stages to authenticated;
grant update (name, probability) on public.crm_pipeline_stages to authenticated;
grant select on public.crm_deal_stage_history to authenticated;
grant select on public.crm_deals to authenticated;
grant insert (company_id, pipeline_id, stage_id, account_id, contact_id, title, description, amount, currency, owner_id, expected_close_date)
  on public.crm_deals to authenticated;
grant update (account_id, contact_id, title, description, amount, currency, owner_id, expected_close_date)
  on public.crm_deals to authenticated;

revoke all on function public.crm_ensure_default_pipeline(uuid) from public, anon, authenticated;
revoke all on function public.crm_seed_company_sales_pipeline() from public, anon, authenticated;
revoke all on function public.crm_touch_deal_updated_at() from public, anon, authenticated;
revoke all on function public.crm_record_deal_stage_history() from public, anon, authenticated;
revoke all on function public.crm_can_read_deal(uuid, uuid) from public, anon;
revoke all on function public.crm_can_manage_deal(uuid, uuid) from public, anon;
grant execute on function public.crm_can_read_deal(uuid, uuid) to authenticated;
grant execute on function public.crm_can_manage_deal(uuid, uuid) to authenticated;
revoke all on function public.crm_create_pipeline(uuid, text) from public, anon;
revoke all on function public.crm_set_default_pipeline(uuid) from public, anon;
revoke all on function public.crm_reorder_pipeline_stages(uuid, uuid[]) from public, anon;
revoke all on function public.crm_move_deal_stage(uuid, uuid, text) from public, anon;
grant execute on function public.crm_create_pipeline(uuid, text) to authenticated;
grant execute on function public.crm_set_default_pipeline(uuid) to authenticated;
grant execute on function public.crm_reorder_pipeline_stages(uuid, uuid[]) to authenticated;
grant execute on function public.crm_move_deal_stage(uuid, uuid, text) to authenticated;

commit;
