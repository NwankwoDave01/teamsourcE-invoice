ALTER TABLE public.products DROP CONSTRAINT IF EXISTS products_tax_category_nrs_check;
ALTER TABLE public.products ADD CONSTRAINT products_tax_category_nrs_check CHECK (tax_category IS NULL OR tax_category IN ('S','Z','E','O'));;
