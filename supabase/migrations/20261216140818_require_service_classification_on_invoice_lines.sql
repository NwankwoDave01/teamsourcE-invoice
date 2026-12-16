
DO $migration$
DECLARE
  v_definition text;
  v_old text;
  v_new text;
BEGIN
  v_definition := pg_get_functiondef(
    'public.update_invoice_atomic(uuid,uuid,jsonb,jsonb)'::regprocedure
  );

  v_old := $old$
    -- Draft persistence allows classification to be completed later.
    -- When supplied, enforce NRS field format limits here. NRS submission
    -- performs the conditional required-field validation and blocks invalid lines.
    IF v_item_type = 'goods' THEN
      IF v_hsn_code IS NOT NULL AND char_length(v_hsn_code) > 7 THEN
        RAISE EXCEPTION 'Goods HSN code must not exceed 7 characters (item position %)', v_pos;
      END IF;
      IF v_product_category IS NOT NULL AND char_length(v_product_category) > 255 THEN
        RAISE EXCEPTION 'Goods product category must not exceed 255 characters (item position %)', v_pos;
      END IF;
    ELSE
      IF v_isic_code IS NOT NULL AND v_isic_code !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'Service ISIC code must contain exactly four digits (item position %)', v_pos;
      END IF;
      IF v_service_category IS NOT NULL AND char_length(v_service_category) > 255 THEN
        RAISE EXCEPTION 'Service category must not exceed 255 characters (item position %)', v_pos;
      END IF;
    END IF;
$old$;

  v_new := $new$
    -- Goods drafts may be saved before the goods classification is completed.
    -- A service row has a database CHECK constraint requiring both service fields.
    IF v_item_type = 'goods' THEN
      IF v_hsn_code IS NOT NULL AND char_length(v_hsn_code) > 7 THEN
        RAISE EXCEPTION 'Goods HSN code must not exceed 7 characters (item position %)', v_pos;
      END IF;
      IF v_product_category IS NOT NULL AND char_length(v_product_category) > 255 THEN
        RAISE EXCEPTION 'Goods product category must not exceed 255 characters (item position %)', v_pos;
      END IF;
    ELSE
      IF v_isic_code IS NULL OR v_isic_code !~ '^[0-9]{4}$' THEN
        RAISE EXCEPTION 'Service line requires an ISIC code of exactly four digits (item position %)', v_pos;
      END IF;
      IF v_service_category IS NULL OR char_length(v_service_category) NOT BETWEEN 1 AND 255 THEN
        RAISE EXCEPTION 'Service line requires a service category of 1 to 255 characters (item position %)', v_pos;
      END IF;
    END IF;
$new$;

  IF position(v_old in v_definition) = 0 THEN
    RAISE EXCEPTION 'Expected draft classification block not found; refusing to change update_invoice_atomic';
  END IF;

  v_definition := replace(v_definition, v_old, v_new);
  EXECUTE v_definition;
END
$migration$;
;
