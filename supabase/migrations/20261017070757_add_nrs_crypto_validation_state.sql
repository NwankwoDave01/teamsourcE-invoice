alter table public.nrs_taxpayer_crypto
  add column if not exists validation_status text not null default 'unverified'
    check (validation_status in ('unverified','format_valid','invalid_format')),
  add column if not exists validation_error text,
  add column if not exists validated_at timestamptz;;
