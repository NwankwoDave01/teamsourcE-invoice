
create unique index if not exists products_company_id_id_uq on public.products(company_id,id);
alter table public.accounting_inventory_movements
  drop constraint if exists accounting_inventory_movements_product_id_fkey;
alter table public.accounting_inventory_movements
  add constraint accounting_inventory_movements_product_company_fk
  foreign key(company_id,product_id) references public.products(company_id,id) on delete restrict;
alter table public.accounting_vendor_bill_lines
  drop constraint if exists accounting_vendor_bill_lines_product_id_fkey;
alter table public.accounting_vendor_bill_lines
  add constraint accounting_vendor_bill_lines_product_company_fk
  foreign key(company_id,product_id) references public.products(company_id,id) on delete restrict;

create table if not exists public.accounting_control_accounts (
 company_id uuid primary key references public.companies(id) on delete restrict,
 accounts_receivable_id uuid,
 accounts_payable_id uuid,
 sales_revenue_id uuid,
 sales_discount_id uuid,
 output_vat_id uuid,
 input_vat_id uuid,
 inventory_asset_id uuid,
 cost_of_goods_sold_id uuid,
 retained_earnings_id uuid,
 opening_balance_equity_id uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 foreign key(company_id,accounts_receivable_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,accounts_payable_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,sales_revenue_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,sales_discount_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,output_vat_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,input_vat_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,inventory_asset_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,cost_of_goods_sold_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,retained_earnings_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict,
 foreign key(company_id,opening_balance_equity_id) references public.accounting_chart_of_accounts(company_id,id) on delete restrict
);
alter table public.accounting_control_accounts enable row level security;
create policy accounting_control_accounts_finance_read on public.accounting_control_accounts for select to authenticated
 using(public.is_company_member((select auth.uid()),company_id) and
 (public.has_role((select auth.uid()),'company_admin'::public.app_role,company_id) or public.has_role((select auth.uid()),'finance_officer'::public.app_role,company_id)));
revoke insert,update,delete,truncate,references,trigger on public.accounting_control_accounts from anon,authenticated;
grant select on public.accounting_control_accounts to authenticated;

create or replace function private.accounting_guard_stock_balance()
returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_qty numeric;
begin
 if tg_op<>'INSERT' then raise exception 'Inventory movement history is immutable'; end if;
 perform pg_advisory_xact_lock(hashtextextended(new.company_id::text||':'||new.product_id::text||':'||new.location_id::text,0));
 select coalesce(sum(quantity_in-quantity_out),0) into v_qty
 from public.accounting_inventory_movements
 where company_id=new.company_id and product_id=new.product_id and location_id=new.location_id;
 if v_qty + new.quantity_in - new.quantity_out < 0 then
  raise exception 'Insufficient stock at this inventory location';
 end if;
 return new;
end $$;
drop trigger if exists accounting_inventory_movement_immutable on public.accounting_inventory_movements;
create trigger accounting_inventory_movement_immutable before insert or update or delete on public.accounting_inventory_movements
for each row execute function private.accounting_guard_stock_balance();

create or replace function public.accounting_set_control_accounts(
 p_company_id uuid,p_accounts_receivable_id uuid,p_accounts_payable_id uuid,p_sales_revenue_id uuid,
 p_sales_discount_id uuid,p_output_vat_id uuid,p_input_vat_id uuid,p_inventory_asset_id uuid,
 p_cost_of_goods_sold_id uuid,p_retained_earnings_id uuid,p_opening_balance_equity_id uuid
) returns void language plpgsql security definer set search_path=pg_catalog,public as $$
declare v_uid uuid;
begin
 v_uid:=private.accounting_assert_access(p_company_id,true);
 if exists (
  select 1 from (values
   (p_accounts_receivable_id,'asset'),(p_accounts_payable_id,'liability'),(p_sales_revenue_id,'revenue'),
   (p_sales_discount_id,'expense'),(p_output_vat_id,'liability'),(p_input_vat_id,'asset'),
   (p_inventory_asset_id,'asset'),(p_cost_of_goods_sold_id,'expense'),
   (p_retained_earnings_id,'equity'),(p_opening_balance_equity_id,'equity')
  ) x(account_id,expected_type)
  join public.accounting_chart_of_accounts a on a.id=x.account_id and a.company_id=p_company_id
  where a.account_type<>x.expected_type or not a.is_active
 ) then raise exception 'Control account type mismatch or inactive account'; end if;
 insert into public.accounting_control_accounts(company_id,accounts_receivable_id,accounts_payable_id,sales_revenue_id,sales_discount_id,
 output_vat_id,input_vat_id,inventory_asset_id,cost_of_goods_sold_id,retained_earnings_id,opening_balance_equity_id)
 values(p_company_id,p_accounts_receivable_id,p_accounts_payable_id,p_sales_revenue_id,p_sales_discount_id,p_output_vat_id,
 p_input_vat_id,p_inventory_asset_id,p_cost_of_goods_sold_id,p_retained_earnings_id,p_opening_balance_equity_id)
 on conflict(company_id) do update set accounts_receivable_id=excluded.accounts_receivable_id,
 accounts_payable_id=excluded.accounts_payable_id,sales_revenue_id=excluded.sales_revenue_id,sales_discount_id=excluded.sales_discount_id,
 output_vat_id=excluded.output_vat_id,input_vat_id=excluded.input_vat_id,inventory_asset_id=excluded.inventory_asset_id,
 cost_of_goods_sold_id=excluded.cost_of_goods_sold_id,retained_earnings_id=excluded.retained_earnings_id,
 opening_balance_equity_id=excluded.opening_balance_equity_id,updated_at=now();
 perform private.accounting_audit(p_company_id,v_uid,'control_accounts.updated','accounting_settings',p_company_id,'{}'::jsonb);
end $$;
revoke all on function public.accounting_set_control_accounts(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid) from public,anon;
grant execute on function public.accounting_set_control_accounts(uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid,uuid) to authenticated;
;
