
-- Parent composite keys enable tenant-safe foreign keys.
create unique index if not exists customers_company_id_id_uq on public.customers(company_id,id);
create unique index if not exists invoices_company_id_id_uq on public.invoices(company_id,id);

create table if not exists public.accounting_vendors (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict,
 vendor_code text not null, vendor_name text not null, email text, phone text, tin text, rc_number text,
 address jsonb not null default '{}'::jsonb, payment_terms_days integer not null default 30 check(payment_terms_days between 0 and 3650),
 currency text not null default 'NGN' check(currency ~ '^[A-Z]{3}$'), is_active boolean not null default true, notes text,
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,id), unique(company_id,vendor_code)
);
create table if not exists public.accounting_vendor_bills (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict,
 vendor_id uuid not null, bill_number text not null, vendor_reference text, bill_date date not null, due_date date not null,
 currency text not null default 'NGN' check(currency ~ '^[A-Z]{3}$'), exchange_rate numeric(20,8) not null default 1 check(exchange_rate>0),
 subtotal numeric(20,4) not null default 0 check(subtotal>=0), tax_total numeric(20,4) not null default 0 check(tax_total>=0),
 discount_total numeric(20,4) not null default 0 check(discount_total>=0), total numeric(20,4) not null default 0 check(total>=0),
 status text not null default 'draft' check(status in ('draft','submitted','approved','posted','partially_paid','paid','voided')),
 notes text, source_document_url text, created_by uuid references auth.users(id) on delete set null,
 approved_by uuid references auth.users(id) on delete set null, approved_at timestamptz, posted_journal_id uuid,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,id), unique(company_id,bill_number),
 foreign key(company_id,vendor_id) references public.accounting_vendors(company_id,id) on delete restrict,
 check(due_date>=bill_date), check(discount_total<=subtotal)
);
create table if not exists public.accounting_vendor_bill_lines (
 id uuid primary key default gen_random_uuid(), company_id uuid not null, bill_id uuid not null, line_number integer not null check(line_number>0),
 product_id uuid, description text not null, quantity numeric(20,4) not null default 1 check(quantity>0),
 unit_cost numeric(20,4) not null check(unit_cost>=0), discount_amount numeric(20,4) not null default 0 check(discount_amount>=0),
 tax_rate numeric(9,4) not null default 0 check(tax_rate between 0 and 100), tax_code text, expense_account_id uuid,
 inventory_item boolean not null default false, line_net numeric(20,4) not null check(line_net>=0),
 tax_amount numeric(20,4) not null default 0 check(tax_amount>=0), line_total numeric(20,4) not null check(line_total>=0),
 created_at timestamptz not null default now(), unique(company_id,bill_id,line_number),
 foreign key(company_id,bill_id) references public.accounting_vendor_bills(company_id,id) on delete cascade,
 foreign key(product_id) references public.products(id) on delete set null,
 foreign key(company_id,expense_account_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 check(discount_amount<=quantity*unit_cost), check(line_total=line_net+tax_amount)
);
create table if not exists public.accounting_bank_accounts (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict,
 account_name text not null, institution_name text, account_number_masked text, currency text not null default 'NGN' check(currency ~ '^[A-Z]{3}$'),
 gl_account_id uuid not null, opening_balance numeric(20,4) not null default 0, opening_balance_date date, is_active boolean not null default true,
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,id), foreign key(company_id,gl_account_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict
);
create table if not exists public.accounting_customer_payments (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict, customer_id uuid,
 payment_number text not null, payment_date date not null, amount numeric(20,4) not null check(amount>0),
 currency text not null default 'NGN' check(currency ~ '^[A-Z]{3}$'), exchange_rate numeric(20,8) not null default 1 check(exchange_rate>0),
 payment_method text not null check(payment_method in ('cash','bank_transfer','card','cheque','pos','other')),
 reference text, bank_account_id uuid, status text not null default 'draft' check(status in ('draft','confirmed','voided','refunded')),
 notes text, created_by uuid references auth.users(id) on delete set null, confirmed_by uuid references auth.users(id) on delete set null,
 confirmed_at timestamptz, journal_id uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,id), unique(company_id,payment_number),
 foreign key(company_id,customer_id) references public.customers(company_id,id) on delete restrict,
 foreign key(company_id,bank_account_id) references public.accounting_bank_accounts(company_id,id) on delete restrict
);
create table if not exists public.accounting_customer_payment_allocations (
 id uuid primary key default gen_random_uuid(), company_id uuid not null, payment_id uuid not null, invoice_id uuid not null,
 amount numeric(20,4) not null check(amount>0), created_at timestamptz not null default now(), unique(company_id,payment_id,invoice_id),
 foreign key(company_id,payment_id) references public.accounting_customer_payments(company_id,id) on delete cascade,
 foreign key(company_id,invoice_id) references public.invoices(company_id,id) on delete restrict
);
create table if not exists public.accounting_vendor_payments (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict, vendor_id uuid not null,
 payment_number text not null, payment_date date not null, amount numeric(20,4) not null check(amount>0),
 currency text not null default 'NGN' check(currency ~ '^[A-Z]{3}$'), exchange_rate numeric(20,8) not null default 1 check(exchange_rate>0),
 payment_method text not null check(payment_method in ('cash','bank_transfer','card','cheque','pos','other')),
 reference text, bank_account_id uuid, status text not null default 'draft' check(status in ('draft','confirmed','voided','refunded')),
 notes text, created_by uuid references auth.users(id) on delete set null, confirmed_by uuid references auth.users(id) on delete set null,
 confirmed_at timestamptz, journal_id uuid, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,id), unique(company_id,payment_number),
 foreign key(company_id,vendor_id) references public.accounting_vendors(company_id,id) on delete restrict,
 foreign key(company_id,bank_account_id) references public.accounting_bank_accounts(company_id,id) on delete restrict
);
create table if not exists public.accounting_vendor_payment_allocations (
 id uuid primary key default gen_random_uuid(), company_id uuid not null, payment_id uuid not null, bill_id uuid not null,
 amount numeric(20,4) not null check(amount>0), created_at timestamptz not null default now(), unique(company_id,payment_id,bill_id),
 foreign key(company_id,payment_id) references public.accounting_vendor_payments(company_id,id) on delete cascade,
 foreign key(company_id,bill_id) references public.accounting_vendor_bills(company_id,id) on delete restrict
);
create table if not exists public.accounting_bank_reconciliations (
 id uuid primary key default gen_random_uuid(), company_id uuid not null, bank_account_id uuid not null,
 statement_start date not null, statement_end date not null, statement_opening_balance numeric(20,4) not null,
 statement_closing_balance numeric(20,4) not null, status text not null default 'draft' check(status in ('draft','completed','voided')),
 completed_by uuid references auth.users(id) on delete set null, completed_at timestamptz,
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 unique(company_id,id), foreign key(company_id,bank_account_id) references public.accounting_bank_accounts(company_id,id) on delete restrict,
 check(statement_end>=statement_start)
);
create table if not exists public.accounting_bank_transactions (
 id uuid primary key default gen_random_uuid(), company_id uuid not null, bank_account_id uuid not null,
 transaction_date date not null, value_date date, description text not null, reference text,
 debit numeric(20,4) not null default 0 check(debit>=0), credit numeric(20,4) not null default 0 check(credit>=0),
 source text not null default 'manual' check(source in ('manual','csv_import','payment','bank_feed')),
 external_id text, matched_journal_id uuid, reconciliation_id uuid,
 status text not null default 'unmatched' check(status in ('unmatched','matched','reconciled','excluded')),
 created_at timestamptz not null default now(),
 foreign key(company_id,bank_account_id) references public.accounting_bank_accounts(company_id,id) on delete restrict,
 foreign key(company_id,reconciliation_id) references public.accounting_bank_reconciliations(company_id,id) on delete restrict,
 check((debit>0 and credit=0) or (credit>0 and debit=0)), unique(company_id,bank_account_id,external_id)
);
create table if not exists public.accounting_tax_codes (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict,
 code text not null, name text not null, tax_type text not null check(tax_type in ('vat','withholding','income_tax','other')),
 rate numeric(9,4) not null check(rate between 0 and 100), applies_to text not null check(applies_to in ('sales','purchases','both')),
 recoverable boolean not null default false, output_account_id uuid, input_account_id uuid,
 effective_from date not null default current_date, effective_to date, is_active boolean not null default true,
 created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(company_id,id), unique(company_id,code),
 foreign key(company_id,output_account_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,input_account_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 check(effective_to is null or effective_to>=effective_from)
);
create table if not exists public.accounting_opening_balances (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict,
 effective_date date not null, currency text not null default 'NGN' check(currency ~ '^[A-Z]{3}$'),
 status text not null default 'draft' check(status in ('draft','approved','posted','reversed')), description text not null,
 journal_id uuid, created_by uuid references auth.users(id) on delete set null, approved_by uuid references auth.users(id) on delete set null,
 posted_at timestamptz, created_at timestamptz not null default now(), unique(company_id,id)
);
create table if not exists public.accounting_opening_balance_lines (
 id uuid primary key default gen_random_uuid(), company_id uuid not null, opening_balance_id uuid not null, account_id uuid not null,
 debit numeric(20,4) not null default 0 check(debit>=0), credit numeric(20,4) not null default 0 check(credit>=0), description text,
 unique(company_id,opening_balance_id,account_id),
 foreign key(company_id,opening_balance_id) references public.accounting_opening_balances(company_id,id) on delete cascade,
 foreign key(company_id,account_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 check((debit>0 and credit=0) or (credit>0 and debit=0))
);
create table if not exists public.accounting_inventory_locations (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict,
 location_code text not null, location_name text not null, address jsonb not null default '{}'::jsonb, is_active boolean not null default true,
 created_at timestamptz not null default now(), unique(company_id,id), unique(company_id,location_code)
);
create table if not exists public.accounting_inventory_movements (
 id uuid primary key default gen_random_uuid(), company_id uuid not null references public.companies(id) on delete restrict,
 product_id uuid not null, location_id uuid not null, movement_date date not null,
 movement_type text not null check(movement_type in ('opening','purchase_receipt','sale_issue','sale_return','purchase_return','adjustment_in','adjustment_out','transfer_in','transfer_out')),
 quantity_in numeric(20,4) not null default 0 check(quantity_in>=0), quantity_out numeric(20,4) not null default 0 check(quantity_out>=0),
 unit_cost numeric(20,4) not null default 0 check(unit_cost>=0), source_module text, source_record_id uuid, reference text, journal_id uuid,
 created_by uuid references auth.users(id) on delete set null, created_at timestamptz not null default now(),
 foreign key(product_id) references public.products(id) on delete restrict,
 foreign key(company_id,location_id) references public.accounting_inventory_locations(company_id,id) on delete restrict,
 check((quantity_in>0 and quantity_out=0) or (quantity_out>0 and quantity_in=0))
);
create unique index if not exists accounting_journal_source_once_idx on public.accounting_journal_entries(company_id,source_module,source_record_id)
 where source_module is not null and source_record_id is not null and reversal_of_journal_id is null;
create index if not exists accounting_vendor_bills_due_idx on public.accounting_vendor_bills(company_id,due_date,status);
create index if not exists accounting_customer_payments_date_idx on public.accounting_customer_payments(company_id,payment_date,status);
create index if not exists accounting_vendor_payments_date_idx on public.accounting_vendor_payments(company_id,payment_date,status);
create index if not exists accounting_bank_transactions_recon_idx on public.accounting_bank_transactions(company_id,bank_account_id,transaction_date,status);
create index if not exists accounting_tax_codes_active_idx on public.accounting_tax_codes(company_id,is_active,tax_type);
create index if not exists accounting_inventory_movements_product_date_idx on public.accounting_inventory_movements(company_id,product_id,location_id,movement_date);
do $$ declare t text; begin
 foreach t in array array['accounting_vendors','accounting_vendor_bills','accounting_vendor_bill_lines','accounting_customer_payments','accounting_customer_payment_allocations','accounting_vendor_payments','accounting_vendor_payment_allocations','accounting_bank_accounts','accounting_bank_transactions','accounting_bank_reconciliations','accounting_tax_codes','accounting_opening_balances','accounting_opening_balance_lines','accounting_inventory_locations','accounting_inventory_movements'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('create policy %I on public.%I for select to authenticated using (public.is_company_member(auth.uid(),company_id) and (public.has_role(auth.uid(),''company_admin''::public.app_role,company_id) or public.has_role(auth.uid(),''finance_officer''::public.app_role,company_id)))',t||'_finance_read',t);
 end loop;
end $$;
revoke insert,update,delete,truncate,references,trigger on public.accounting_vendors,public.accounting_vendor_bills,public.accounting_vendor_bill_lines,public.accounting_customer_payments,public.accounting_customer_payment_allocations,public.accounting_vendor_payments,public.accounting_vendor_payment_allocations,public.accounting_bank_accounts,public.accounting_bank_transactions,public.accounting_bank_reconciliations,public.accounting_tax_codes,public.accounting_opening_balances,public.accounting_opening_balance_lines,public.accounting_inventory_locations,public.accounting_inventory_movements from anon,authenticated;
grant select on public.accounting_vendors,public.accounting_vendor_bills,public.accounting_vendor_bill_lines,public.accounting_customer_payments,public.accounting_customer_payment_allocations,public.accounting_vendor_payments,public.accounting_vendor_payment_allocations,public.accounting_bank_accounts,public.accounting_bank_transactions,public.accounting_bank_reconciliations,public.accounting_tax_codes,public.accounting_opening_balances,public.accounting_opening_balance_lines,public.accounting_inventory_locations,public.accounting_inventory_movements to authenticated;
;
