BEGIN;

-- Keep the existing signed-invoice posting contract and security model intact.
-- Only improve insufficient-stock diagnostics so finance staff can resolve the
-- correct product/location instead of receiving opaque UUIDs.
CREATE OR REPLACE FUNCTION public.accounting_process_invoice(p_company_id uuid, p_invoice_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_uid uuid;
  v_invoice public.invoices%ROWTYPE;
  v_control public.accounting_control_accounts%ROWTYPE;
  v_period public.accounting_periods%ROWTYPE;
  v_currency text;
  v_lines jsonb;
  v_journal uuid;
  v_is_credit boolean;
  v_cost numeric;
  v_product record;
  v_avg numeric;
  v_stock numeric;
  v_has_goods boolean;
  v_product_name text;
  v_product_sku text;
  v_location_name text;
BEGIN
  IF auth.uid() IS NULL AND coalesce(auth.jwt()->>'role', '') = 'service_role' THEN
    v_uid := NULL;
  ELSE
    v_uid := private.accounting_assert_access(p_company_id, false);
  END IF;

  SELECT * INTO v_invoice
  FROM public.invoices
  WHERE company_id = p_company_id AND id = p_invoice_id
  FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Invoice not found'; END IF;

  IF v_invoice.status::text NOT IN ('Signed', 'Confirmed')
     OR NOT (v_invoice.submission_status::text = 'signed'
             OR v_invoice.nrs_signed_at IS NOT NULL
             OR v_invoice.csid IS NOT NULL) THEN
    RAISE EXCEPTION 'Only NRS-signed invoices with compliance evidence can be posted';
  END IF;

  SELECT id INTO v_journal
  FROM public.accounting_journal_entries
  WHERE company_id = p_company_id
    AND source_module = 'invoice'
    AND source_record_id = p_invoice_id;
  IF v_journal IS NOT NULL THEN
    UPDATE public.accounting_invoice_posting_queue
       SET status = 'posted', journal_id = v_journal, processed_at = now(), updated_at = now()
     WHERE company_id = p_company_id AND invoice_id = p_invoice_id;
    RETURN v_journal;
  END IF;

  SELECT base_currency INTO v_currency
  FROM public.accounting_settings
  WHERE company_id = p_company_id;
  v_currency := coalesce(v_currency, 'NGN');
  IF upper(v_invoice.currency) <> v_currency THEN
    RAISE EXCEPTION 'Invoice currency must match company base currency (%)', v_currency;
  END IF;
  IF v_invoice.total <= 0 OR v_invoice.subtotal < 0 OR v_invoice.tax < 0
     OR abs(v_invoice.total - (v_invoice.subtotal + v_invoice.tax)) > 0.02 THEN
    RAISE EXCEPTION 'Invoice totals are invalid';
  END IF;

  SELECT * INTO v_period
  FROM public.accounting_periods
  WHERE company_id = p_company_id
    AND v_invoice.issue_date BETWEEN starts_on AND ends_on
    AND status = 'open'
  ORDER BY starts_on
  LIMIT 1
  FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'No open accounting period contains invoice issue date'; END IF;

  SELECT * INTO v_control
  FROM public.accounting_control_accounts
  WHERE company_id = p_company_id;
  IF NOT FOUND OR v_control.accounts_receivable_id IS NULL OR v_control.sales_revenue_id IS NULL THEN
    RAISE EXCEPTION 'Configure Accounts Receivable and Sales Revenue control accounts before invoice posting';
  END IF;
  IF v_invoice.tax > 0 AND v_control.output_vat_id IS NULL THEN
    RAISE EXCEPTION 'Configure Output VAT before posting taxable invoices';
  END IF;

  v_is_credit := v_invoice.invoice_type = '380';
  v_lines := jsonb_build_array(
    jsonb_build_object(
      'account_id', CASE WHEN v_is_credit THEN v_control.sales_revenue_id ELSE v_control.accounts_receivable_id END,
      'debit', CASE WHEN v_is_credit THEN v_invoice.subtotal ELSE v_invoice.total END,
      'credit', 0,
      'description', 'Invoice ' || v_invoice.number
    ),
    jsonb_build_object(
      'account_id', CASE WHEN v_is_credit THEN v_control.accounts_receivable_id ELSE v_control.sales_revenue_id END,
      'debit', 0,
      'credit', CASE WHEN v_is_credit THEN v_invoice.total ELSE v_invoice.subtotal END,
      'description', 'Invoice ' || v_invoice.number
    )
  );
  IF v_invoice.tax > 0 THEN
    v_lines := v_lines || jsonb_build_array(jsonb_build_object(
      'account_id', v_control.output_vat_id,
      'debit', CASE WHEN v_is_credit THEN v_invoice.tax ELSE 0 END,
      'credit', CASE WHEN v_is_credit THEN 0 ELSE v_invoice.tax END,
      'description', 'Output VAT - ' || v_invoice.number
    ));
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.invoice_lines l
    JOIN public.products p ON p.company_id = p_company_id AND p.id = l.product_id
    WHERE l.invoice_id = p_invoice_id AND p.item_type = 'goods'
  ) INTO v_has_goods;

  IF v_has_goods THEN
    IF v_control.inventory_asset_id IS NULL OR v_control.cost_of_goods_sold_id IS NULL THEN
      RAISE EXCEPTION 'Configure Inventory Asset and Cost of Goods Sold before posting goods invoices';
    END IF;
    IF NOT v_is_credit THEN
      FOR v_product IN
        SELECT
          l.product_id,
          coalesce(
            l.inventory_location_id,
            (SELECT il.id FROM public.accounting_inventory_locations il
             WHERE il.company_id = p_company_id AND il.is_active AND il.is_default LIMIT 1),
            (SELECT (array_agg(il.id ORDER BY il.id))[1]
             FROM public.accounting_inventory_locations il
             WHERE il.company_id = p_company_id AND il.is_active
             HAVING count(*) = 1)
          ) AS location_id,
          sum(l.qty)::numeric(20,4) AS qty
        FROM public.invoice_lines l
        JOIN public.products p ON p.company_id = p_company_id AND p.id = l.product_id AND p.item_type = 'goods'
        WHERE l.invoice_id = p_invoice_id AND l.product_id IS NOT NULL
        GROUP BY l.product_id, l.inventory_location_id
      LOOP
        IF v_product.location_id IS NULL THEN
          RAISE EXCEPTION 'An active default inventory location is required for goods invoice %', v_invoice.number;
        END IF;

        PERFORM pg_advisory_xact_lock(hashtextextended(
          p_company_id::text || ':' || v_product.product_id::text || ':' || v_product.location_id::text, 0
        ));

        SELECT
          coalesce(sum(quantity_in - quantity_out), 0),
          coalesce(sum(quantity_in * unit_cost) - sum(quantity_out * unit_cost), 0)
        INTO v_stock, v_cost
        FROM public.accounting_inventory_movements
        WHERE company_id = p_company_id
          AND product_id = v_product.product_id
          AND location_id = v_product.location_id
          AND movement_date <= v_invoice.issue_date;

        IF v_stock < v_product.qty OR v_stock <= 0 THEN
          SELECT p.name, p.sku, il.location_name
            INTO v_product_name, v_product_sku, v_location_name
          FROM public.products p
          LEFT JOIN public.accounting_inventory_locations il
            ON il.company_id = p_company_id AND il.id = v_product.location_id
          WHERE p.company_id = p_company_id AND p.id = v_product.product_id;

          RAISE EXCEPTION
            'Insufficient stock for % (SKU %): location %, required quantity %, available quantity %. Record a verified inventory opening or stock receipt before retrying.',
            coalesce(v_product_name, v_product.product_id::text),
            coalesce(v_product_sku, 'not recorded'),
            coalesce(v_location_name, v_product.location_id::text),
            v_product.qty,
            greatest(v_stock, 0);
        END IF;

        v_avg := v_cost / v_stock;
        IF v_avg < 0 THEN RAISE EXCEPTION 'Invalid weighted-average cost'; END IF;

        INSERT INTO public.accounting_inventory_movements(
          company_id, product_id, location_id, movement_date, movement_type,
          quantity_in, quantity_out, unit_cost, source_module, source_record_id, reference, created_by
        ) VALUES (
          p_company_id, v_product.product_id, v_product.location_id, v_invoice.issue_date,
          'sale_issue', 0, v_product.qty, round(v_avg, 4), 'invoice', p_invoice_id,
          v_invoice.number, v_uid
        );

        v_lines := v_lines || jsonb_build_array(
          jsonb_build_object(
            'account_id', v_control.cost_of_goods_sold_id,
            'debit', round(v_avg * v_product.qty, 4), 'credit', 0,
            'description', 'COGS - ' || v_invoice.number
          ),
          jsonb_build_object(
            'account_id', v_control.inventory_asset_id,
            'debit', 0, 'credit', round(v_avg * v_product.qty, 4),
            'description', 'Inventory issued - ' || v_invoice.number
          )
        );
      END LOOP;
    END IF;
  END IF;

  v_journal := private.accounting_create_posted_journal(
    p_company_id, v_invoice.issue_date, v_period.id,
    'Invoice posting: ' || v_invoice.number, v_currency, v_lines,
    'invoice', p_invoice_id, v_uid, false
  );

  UPDATE public.accounting_invoice_posting_queue
     SET status = 'posted', journal_id = v_journal, processed_at = now(),
         last_error = NULL, updated_at = now()
   WHERE company_id = p_company_id AND invoice_id = p_invoice_id;

  PERFORM private.accounting_audit(
    p_company_id, v_uid, 'invoice.posted_to_ledger', 'invoice', p_invoice_id,
    jsonb_build_object('journal_id', v_journal, 'invoice_number', v_invoice.number)
  );
  RETURN v_journal;
EXCEPTION WHEN OTHERS THEN
  UPDATE public.accounting_invoice_posting_queue
     SET status = 'failed', attempts = attempts + 1,
         last_error = left(sqlerrm, 1000), updated_at = now()
   WHERE company_id = p_company_id AND invoice_id = p_invoice_id;
  RAISE;
END;
$$;

REVOKE ALL ON FUNCTION public.accounting_process_invoice(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.accounting_process_invoice(uuid, uuid) TO authenticated, service_role;

COMMIT;;
