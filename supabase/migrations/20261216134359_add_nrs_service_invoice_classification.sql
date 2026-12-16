
-- NRS service classification support for catalog products and invoice-line snapshots.
-- Existing goods data remains valid; no classification values are fabricated.

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS isic_code text,
  ADD COLUMN IF NOT EXISTS service_category text;

ALTER TABLE public.invoice_lines
  ADD COLUMN IF NOT EXISTS item_type text NOT NULL DEFAULT 'goods',
  ADD COLUMN IF NOT EXISTS isic_code text,
  ADD COLUMN IF NOT EXISTS service_category text;

-- Normalize the existing product type and enforce the two supported values.
UPDATE public.products
SET item_type = lower(btrim(COALESCE(NULLIF(item_type, ''), 'goods')))
WHERE item_type IS DISTINCT FROM lower(btrim(COALESCE(NULLIF(item_type, ''), 'goods')));

ALTER TABLE public.products
  ALTER COLUMN item_type SET DEFAULT 'goods',
  ALTER COLUMN item_type SET NOT NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.products'::regclass
      AND conname = 'products_item_type_nrs_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_item_type_nrs_check
      CHECK (item_type IN ('goods', 'service'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.products'::regclass
      AND conname = 'products_service_classification_nrs_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_service_classification_nrs_check
      CHECK (
        item_type <> 'service'
        OR (
          isic_code ~ '^[0-9]{4}$'
          AND char_length(btrim(service_category)) BETWEEN 1 AND 255
        )
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.invoice_lines'::regclass
      AND conname = 'invoice_lines_item_type_nrs_check'
  ) THEN
    ALTER TABLE public.invoice_lines
      ADD CONSTRAINT invoice_lines_item_type_nrs_check
      CHECK (item_type IN ('goods', 'service'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conrelid = 'public.invoice_lines'::regclass
      AND conname = 'invoice_lines_service_classification_nrs_check'
  ) THEN
    ALTER TABLE public.invoice_lines
      ADD CONSTRAINT invoice_lines_service_classification_nrs_check
      CHECK (
        item_type <> 'service'
        OR (
          isic_code ~ '^[0-9]{4}$'
          AND char_length(btrim(service_category)) BETWEEN 1 AND 255
        )
      );
  END IF;
END
$$;

-- Backfill the invoice-line snapshot from the catalog only where a value is absent.
-- Custom lines (product_id IS NULL) are deliberately left untouched.
UPDATE public.invoice_lines AS line
SET
  item_type = lower(COALESCE(NULLIF(btrim(product.item_type), ''), 'goods')),
  hsn_code = CASE
    WHEN lower(COALESCE(NULLIF(btrim(product.item_type), ''), 'goods')) = 'goods'
      THEN COALESCE(NULLIF(btrim(line.hsn_code), ''), NULLIF(btrim(product.hsn_code), ''), NULLIF(btrim(product.item_classification_code), ''))
    ELSE NULL
  END,
  product_category = CASE
    WHEN lower(COALESCE(NULLIF(btrim(product.item_type), ''), 'goods')) = 'goods'
      THEN COALESCE(NULLIF(btrim(line.product_category), ''), NULLIF(btrim(product.product_category), ''))
    ELSE NULL
  END,
  isic_code = CASE
    WHEN lower(COALESCE(NULLIF(btrim(product.item_type), ''), 'goods')) = 'service'
      THEN COALESCE(NULLIF(btrim(line.isic_code), ''), NULLIF(btrim(product.isic_code), ''))
    ELSE NULL
  END,
  service_category = CASE
    WHEN lower(COALESCE(NULLIF(btrim(product.item_type), ''), 'goods')) = 'service'
      THEN COALESCE(NULLIF(btrim(line.service_category), ''), NULLIF(btrim(product.service_category), ''))
    ELSE NULL
  END
FROM public.products AS product
WHERE line.product_id = product.id;

-- Product-linked invoice lines inherit a point-in-time copy of the NRS classification.
-- This does not update historical invoice lines when a product is later edited.
CREATE OR REPLACE FUNCTION public.sync_invoice_line_nrs_classification_from_product()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_product public.products%ROWTYPE;
BEGIN
  IF NEW.product_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT product.*
    INTO v_product
  FROM public.products AS product
  JOIN public.invoices AS invoice
    ON invoice.id = NEW.invoice_id
   AND invoice.company_id = product.company_id
  WHERE product.id = NEW.product_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Selected invoice-line product is unavailable for this company';
  END IF;

  NEW.item_type := lower(COALESCE(NULLIF(btrim(v_product.item_type), ''), 'goods'));

  IF NEW.item_type = 'service' THEN
    NEW.isic_code := COALESCE(NULLIF(btrim(v_product.isic_code), ''), NULLIF(btrim(NEW.isic_code), ''));
    NEW.service_category := COALESCE(NULLIF(btrim(v_product.service_category), ''), NULLIF(btrim(NEW.service_category), ''));
    NEW.hsn_code := NULL;
    NEW.product_category := NULL;
  ELSE
    NEW.hsn_code := COALESCE(
      NULLIF(btrim(v_product.hsn_code), ''),
      NULLIF(btrim(NEW.hsn_code), ''),
      NULLIF(btrim(v_product.item_classification_code), ''),
      NULLIF(btrim(NEW.item_classification_code), '')
    );
    NEW.product_category := COALESCE(
      NULLIF(btrim(v_product.product_category), ''),
      NULLIF(btrim(NEW.product_category), '')
    );
    NEW.isic_code := NULL;
    NEW.service_category := NULL;
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_sync_invoice_line_nrs_classification_from_product
  ON public.invoice_lines;

CREATE TRIGGER trg_sync_invoice_line_nrs_classification_from_product
BEFORE INSERT OR UPDATE OF product_id
ON public.invoice_lines
FOR EACH ROW
EXECUTE FUNCTION public.sync_invoice_line_nrs_classification_from_product();

COMMENT ON COLUMN public.products.item_type IS
  'NRS invoice-line classification: goods or service.';
COMMENT ON COLUMN public.products.isic_code IS
  'NRS ISIC classification code; required for service products (4 digits).';
COMMENT ON COLUMN public.products.service_category IS
  'NRS service category; required for service products (maximum 255 characters).';
COMMENT ON COLUMN public.invoice_lines.item_type IS
  'Point-in-time NRS item classification: goods or service.';
COMMENT ON COLUMN public.invoice_lines.isic_code IS
  'NRS ISIC classification snapshot; required when item_type is service.';
COMMENT ON COLUMN public.invoice_lines.service_category IS
  'NRS service-category snapshot; required when item_type is service.';
;
