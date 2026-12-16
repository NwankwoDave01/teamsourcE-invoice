
DO $migration$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef(
    'public.update_invoice_atomic(uuid,uuid,jsonb,jsonb)'::regprocedure
  );

  v_old := '  v_product_id UUID;';
  v_new := v_old || E'\n  v_product public.products%ROWTYPE;\n  v_item_type TEXT;\n  v_hsn_code TEXT;\n  v_product_category TEXT;\n  v_isic_code TEXT;\n  v_service_category TEXT;';
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected declaration not found in update_invoice_atomic';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := $old$
    -- Verify product belongs to the same company if product_id is provided
    IF NULLIF(trim(v_line->>'product_id'), '') IS NOT NULL THEN
      v_product_id := (v_line->>'product_id')::uuid;
      IF NOT EXISTS (
        SELECT 1 FROM public.products
        WHERE id = v_product_id AND company_id = p_company_id
      ) THEN
        RAISE EXCEPTION 'Product % does not belong to company % (item position %)', v_product_id, p_company_id, v_pos;
      END IF;
    END IF;
$old$;
  v_new := $new$
    -- Resolve classification from the same-company product or the custom line snapshot.
    v_item_type := lower(COALESCE(NULLIF(trim(v_line->>'item_type'), ''), 'goods'));
    v_hsn_code := NULLIF(trim(v_line->>'hsn_code'), '');
    v_product_category := NULLIF(trim(v_line->>'product_category'), '');
    v_isic_code := NULLIF(trim(v_line->>'isic_code'), '');
    v_service_category := NULLIF(trim(v_line->>'service_category'), '');

    IF NULLIF(trim(v_line->>'product_id'), '') IS NOT NULL THEN
      v_product_id := (v_line->>'product_id')::uuid;
      SELECT * INTO v_product
      FROM public.products
      WHERE id = v_product_id
        AND company_id = p_company_id;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Product % does not belong to company % (item position %)', v_product_id, p_company_id, v_pos;
      END IF;

      v_item_type := lower(COALESCE(NULLIF(trim(v_product.item_type), ''), 'goods'));
      IF v_item_type = 'goods' THEN
        v_hsn_code := COALESCE(
          NULLIF(trim(v_product.hsn_code), ''),
          NULLIF(trim(v_product.item_classification_code), ''),
          v_hsn_code
        );
        v_product_category := COALESCE(NULLIF(trim(v_product.product_category), ''), v_product_category);
        v_isic_code := NULL;
        v_service_category := NULL;
      ELSE
        v_isic_code := COALESCE(NULLIF(trim(v_product.isic_code), ''), v_isic_code);
        v_service_category := COALESCE(NULLIF(trim(v_product.service_category), ''), v_service_category);
        v_hsn_code := NULL;
        v_product_category := NULL;
      END IF;
    END IF;

    IF v_item_type NOT IN ('goods', 'service') THEN
      RAISE EXCEPTION 'Line item_type must be goods or service (item position %)', v_pos;
    END IF;

    IF v_item_type = 'goods' THEN
      IF v_hsn_code IS NULL OR char_length(v_hsn_code) > 7 THEN
        RAISE EXCEPTION 'Goods line requires an HSN code of at most 7 characters (item position %)', v_pos;
      END IF;
      IF v_product_category IS NULL OR char_length(v_product_category) > 255 THEN
        RAISE EXCEPTION 'Goods line requires a product category of at most 255 characters (item position %)', v_pos;
      END IF;
    ELSE
      IF v_isic_code IS NULL OR v_isic_code !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'Service line requires a four-digit ISIC code (item position %)', v_pos;
      END IF;
      IF v_service_category IS NULL OR char_length(v_service_category) > 255 THEN
        RAISE EXCEPTION 'Service line requires a service category of at most 255 characters (item position %)', v_pos;
      END IF;
    END IF;
$new$;
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected product ownership validation block not found in update_invoice_atomic';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := $old$
      tax_scheme,
      item_classification_code,
      hsn_code,
      product_category
$old$;
  v_new := $new$
      tax_scheme,
      item_type,
      isic_code,
      service_category,
      item_classification_code,
      hsn_code,
      product_category
$new$;
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected invoice line insert column block not found';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  v_old := $old$
      'VAT',
      NULLIF(trim(v_line->>'item_classification_code'), ''),
      NULLIF(trim(v_line->>'hsn_code'), ''),
      NULLIF(trim(v_line->>'product_category'), '')
$old$;
  v_new := $new$
      'VAT',
      lower(COALESCE(NULLIF(trim(v_line->>'item_type'), ''), 'goods')),
      NULLIF(trim(v_line->>'isic_code'), ''),
      NULLIF(trim(v_line->>'service_category'), ''),
      NULLIF(trim(v_line->>'item_classification_code'), ''),
      NULLIF(trim(v_line->>'hsn_code'), ''),
      NULLIF(trim(v_line->>'product_category'), '')
$new$;
  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected invoice line insert values block not found';
  END IF;
  v_definition := replace(v_definition, v_old, v_new);

  -- Product-linked rows get authoritative catalog snapshots from the existing BEFORE INSERT trigger.
  -- Custom rows keep the caller-supplied item_type and conditional classification fields.
  EXECUTE v_definition;
END
$migration$;
;
