ALTER TABLE public.invoice_lines
  ADD CONSTRAINT invoice_lines_nrs_classification_shape
  CHECK (
    (
      lower(item_type) = 'goods'
      AND coalesce(nullif(btrim(hsn_code), ''), nullif(btrim(item_classification_code), '')) ~ '^[0-9]{4}(\.00)?$'
      AND nullif(btrim(product_category), '') IS NOT NULL
      AND nullif(btrim(isic_code), '') IS NULL
      AND nullif(btrim(service_category), '') IS NULL
    )
    OR
    (
      lower(item_type) = 'service'
      AND btrim(coalesce(isic_code, '')) ~ '^[0-9]{4}$'
      AND nullif(btrim(service_category), '') IS NOT NULL
      AND nullif(btrim(hsn_code), '') IS NULL
      AND nullif(btrim(item_classification_code), '') IS NULL
      AND nullif(btrim(product_category), '') IS NULL
    )
  ) NOT VALID;

COMMENT ON CONSTRAINT invoice_lines_nrs_classification_shape ON public.invoice_lines IS
  'Enforces mutually exclusive NRS goods (HSN/product_category) and service (ISIC/service_category) classification on new or updated invoice lines. Existing legacy rows are not validated until separately remediated.';
