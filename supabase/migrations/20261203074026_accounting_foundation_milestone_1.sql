
create table public.accounting_settings (
  company_id uuid primary key references public.companies(id) on delete restrict,
  base_currency text not null default 'NGN' check (base_currency ~ '^[A-Z]{3}$'),
  decimal_places smallint not null default 2 check (decimal_places between 0 and 4),
  require_separate_approver boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null
);

create table public.accounting_fiscal_years (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  name text not null check (length(trim(name)) between 1 and 80),
  starts_on date not null,
  ends_on date not null,
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint accounting_fiscal_years_dates_check check (ends_on >= starts_on),
  constraint accounting_fiscal_years_company_id_id_unique unique (company_id,id),
  constraint accounting_fiscal_years_company_name_unique unique (company_id,name)
);

create table public.accounting_periods (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  fiscal_year_id uuid not null,
  name text not null check (length(trim(name)) between 1 and 80),
  starts_on date not null,
  ends_on date not null,
  status text not null default 'open' check (status in ('open','closed','locked')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint accounting_periods_dates_check check (ends_on >= starts_on),
  constraint accounting_periods_company_id_id_unique unique (company_id,id),
  constraint accounting_periods_fiscal_year_fk
    foreign key (company_id,fiscal_year_id)
    references public.accounting_fiscal_years(company_id,id) on delete restrict
);

create table public.accounting_chart_of_accounts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  account_code text not null check (length(trim(account_code)) between 1 and 32),
  account_name text not null check (length(trim(account_name)) between 1 and 160),
  account_type text not null check (account_type in ('asset','liability','equity','revenue','expense')),
  account_subtype text,
  normal_balance text not null check (normal_balance in ('debit','credit')),
  parent_account_id uuid,
  is_control_account boolean not null default false,
  allow_manual_posting boolean not null default true,
  is_active boolean not null default true,
  description text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  constraint accounting_chart_of_accounts_company_id_id_unique unique (company_id,id),
  constraint accounting_chart_of_accounts_parent_fk
    foreign key (company_id,parent_account_id)
    references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
  constraint accounting_chart_of_accounts_not_own_parent
    check (parent_account_id is null or parent_account_id <> id)
);

create unique index accounting_chart_of_accounts_code_ci_uidx
  on public.accounting_chart_of_accounts(company_id, lower(account_code));
create index accounting_chart_of_accounts_parent_idx
  on public.accounting_chart_of_accounts(company_id,parent_account_id);

create table public.accounting_journal_entries (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete restrict,
  journal_number text not null check (length(trim(journal_number)) between 1 and 64),
  journal_date date not null,
  period_id uuid not null,
  description text not null check (length(trim(description)) between 1 and 2000),
  reference text,
  currency text not null default 'NGN' check (currency ~ '^[A-Z]{3}$'),
  status text not null default 'draft'
    check (status in ('draft','submitted','approved','posted','reversed')),
  source_module text,
  source_record_id uuid,
  reversal_of_journal_id uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  submitted_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  posted_by uuid references auth.users(id) on delete set null,
  posted_at timestamptz,
  constraint accounting_journal_entries_company_id_id_unique unique (company_id,id),
  constraint accounting_journal_entries_company_number_unique unique (company_id,journal_number),
  constraint accounting_journal_entries_period_fk
    foreign key (company_id,period_id)
    references public.accounting_periods(company_id,id) on delete restrict,
  constraint accounting_journal_entries_reversal_fk
    foreign key (company_id,reversal_of_journal_id)
    references public.accounting_journal_entries(company_id,id) on delete restrict,
  constraint accounting_journal_entries_not_self_reversal
    check (reversal_of_journal_id is null or reversal_of_journal_id <> id)
);
create unique index accounting_journal_entries_one_reversal_uidx
  on public.accounting_journal_entries(company_id,reversal_of_journal_id)
  where reversal_of_journal_id is not null;
create index accounting_journal_entries_company_date_idx
  on public.accounting_journal_entries(company_id,journal_date);
create index accounting_journal_entries_company_status_idx
  on public.accounting_journal_entries(company_id,status);

create table public.accounting_journal_lines (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  journal_entry_id uuid not null,
  line_number integer not null check (line_number > 0),
  account_id uuid not null,
  description text,
  debit numeric(20,4) not null default 0 check (debit >= 0),
  credit numeric(20,4) not null default 0 check (credit >= 0),
  created_at timestamptz not null default now(),
  constraint accounting_journal_lines_one_sided_amount
    check (not (debit > 0 and credit > 0)),
  constraint accounting_journal_lines_company_journal_fk
    foreign key (company_id,journal_entry_id)
    references public.accounting_journal_entries(company_id,id) on delete restrict,
  constraint accounting_journal_lines_company_account_fk
    foreign key (company_id,account_id)
    references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
  constraint accounting_journal_lines_unique_line unique (company_id,journal_entry_id,line_number)
);
create index accounting_journal_lines_company_account_idx
  on public.accounting_journal_lines(company_id,account_id);
create index accounting_journal_lines_journal_idx
  on public.accounting_journal_lines(company_id,journal_entry_id);

create table public.accounting_audit_log (
  id bigint generated always as identity primary key,
  company_id uuid not null references public.companies(id) on delete restrict,
  actor_id uuid references auth.users(id) on delete set null,
  action text not null check (length(trim(action)) between 1 and 100),
  entity_type text not null check (length(trim(entity_type)) between 1 and 100),
  entity_id uuid,
  details jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index accounting_audit_log_company_created_idx
  on public.accounting_audit_log(company_id,created_at desc);

alter table public.accounting_settings enable row level security;
alter table public.accounting_fiscal_years enable row level security;
alter table public.accounting_periods enable row level security;
alter table public.accounting_chart_of_accounts enable row level security;
alter table public.accounting_journal_entries enable row level security;
alter table public.accounting_journal_lines enable row level security;
alter table public.accounting_audit_log enable row level security;

create policy "Accounting roles can read settings"
  on public.accounting_settings for select to authenticated
  using (public.is_company_member((select auth.uid()),company_id)
    and (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id)
      or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));

create policy "Accounting roles can read fiscal years"
  on public.accounting_fiscal_years for select to authenticated
  using (public.is_company_member((select auth.uid()),company_id)
    and (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id)
      or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));

create policy "Accounting roles can read periods"
  on public.accounting_periods for select to authenticated
  using (public.is_company_member((select auth.uid()),company_id)
    and (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id)
      or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));

create policy "Accounting roles can read chart of accounts"
  on public.accounting_chart_of_accounts for select to authenticated
  using (public.is_company_member((select auth.uid()),company_id)
    and (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id)
      or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));

create policy "Accounting roles can read journals"
  on public.accounting_journal_entries for select to authenticated
  using (public.is_company_member((select auth.uid()),company_id)
    and (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id)
      or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));

create policy "Accounting roles can read journal lines"
  on public.accounting_journal_lines for select to authenticated
  using (public.is_company_member((select auth.uid()),company_id)
    and (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id)
      or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));

create policy "Accounting roles can read accounting audit log"
  on public.accounting_audit_log for select to authenticated
  using (public.is_company_member((select auth.uid()),company_id)
    and (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id)
      or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));

revoke all on public.accounting_settings, public.accounting_fiscal_years,
  public.accounting_periods, public.accounting_chart_of_accounts,
  public.accounting_journal_entries, public.accounting_journal_lines,
  public.accounting_audit_log from anon, authenticated;

grant select on public.accounting_settings, public.accounting_fiscal_years,
  public.accounting_periods, public.accounting_chart_of_accounts,
  public.accounting_journal_entries, public.accounting_journal_lines,
  public.accounting_audit_log to authenticated;

grant all on public.accounting_settings, public.accounting_fiscal_years,
  public.accounting_periods, public.accounting_chart_of_accounts,
  public.accounting_journal_entries, public.accounting_journal_lines to service_role;
grant select, insert on public.accounting_audit_log to service_role;
revoke update, delete, truncate on public.accounting_audit_log from service_role;

create or replace view public.accounting_general_ledger
with (security_invoker = true) as
select
  jl.id as journal_line_id,
  jl.company_id,
  je.id as journal_entry_id,
  je.journal_number,
  je.journal_date,
  je.description as journal_description,
  je.reference,
  je.currency,
  je.status,
  a.id as account_id,
  a.account_code,
  a.account_name,
  jl.line_number,
  jl.description as line_description,
  jl.debit,
  jl.credit,
  sum(jl.debit - jl.credit) over (
    partition by jl.company_id,a.id
    order by je.journal_date,je.created_at,je.id,jl.line_number
    rows between unbounded preceding and current row
  ) as running_balance
from public.accounting_journal_lines jl
join public.accounting_journal_entries je
  on je.company_id=jl.company_id and je.id=jl.journal_entry_id
join public.accounting_chart_of_accounts a
  on a.company_id=jl.company_id and a.id=jl.account_id
where je.status='posted';

create or replace view public.accounting_trial_balance
with (security_invoker = true) as
select
  a.company_id,
  a.id as account_id,
  a.account_code,
  a.account_name,
  a.account_type,
  a.normal_balance,
  coalesce(sum(jl.debit),0)::numeric(20,4) as total_debits,
  coalesce(sum(jl.credit),0)::numeric(20,4) as total_credits,
  coalesce(sum(jl.debit-jl.credit),0)::numeric(20,4) as net_balance
from public.accounting_chart_of_accounts a
left join public.accounting_journal_lines jl
  on jl.company_id=a.company_id and jl.account_id=a.id
left join public.accounting_journal_entries je
  on je.company_id=jl.company_id and je.id=jl.journal_entry_id and je.status='posted'
where a.is_active=true
group by a.company_id,a.id,a.account_code,a.account_name,a.account_type,a.normal_balance
having count(je.id)=0 or count(je.id)>0;

grant select on public.accounting_general_ledger, public.accounting_trial_balance to authenticated;
revoke all on public.accounting_general_ledger, public.accounting_trial_balance from anon;
;
