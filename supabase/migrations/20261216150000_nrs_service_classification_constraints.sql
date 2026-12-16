-- NRS service classification guardrails.
-- Existing product and invoice-line service rows must always have an actual
-- four-digit ISIC value and a non-empty service category. PostgreSQL CHECK
-- constraints accept NULL results, so explicit IS NOT NULL tests are needed.

ALTER TABLE public.products
  DROP CONSTRAINT IF EXISTS products_service_classification_nrs_check;
ALTER TABLE public.products
  ADD CONSTRAINT products_service_classification_nrs_check
  CHECK (
    item_type <> 'service'
    OR (
      isic_code IS NOT NULL
      AND isic_code ~ '^[0-9]{4}$'
      AND service_category IS NOT NULL
      AND char_length(btrim(service_category)) BETWEEN 1 AND 255
    )
  );

ALTER TABLE public.invoice_lines
  DROP CONSTRAINT IF EXISTS invoice_lines_service_classification_nrs_check;
ALTER TABLE public.invoice_lines
  ADD CONSTRAINT invoice_lines_service_classification_nrs_check
  CHECK (
    item_type <> 'service'
    OR (
      isic_code IS NOT NULL
      AND isic_code ~ '^[0-9]{4}$'
      AND service_category IS NOT NULL
      AND char_length(btrim(service_category)) BETWEEN 1 AND 255
    )
  );

COMMENT ON CONSTRAINT products_service_classification_nrs_check ON public.products IS
  'NRS service items require a non-null four-digit ISIC code and non-empty service category (max 255 characters).';
COMMENT ON CONSTRAINT invoice_lines_service_classification_nrs_check ON public.invoice_lines IS
  'NRS service invoice lines require a non-null four-digit ISIC code and non-empty service category (max 255 characters).';
