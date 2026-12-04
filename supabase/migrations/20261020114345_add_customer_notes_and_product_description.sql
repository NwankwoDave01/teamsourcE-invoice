ALTER TABLE public.customers ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS description text;
COMMENT ON COLUMN public.customers.notes IS 'Internal notes for company staff; do not expose on customer-facing invoices.';
COMMENT ON COLUMN public.products.description IS 'Default product description for invoice line items; editable on each invoice.';;
