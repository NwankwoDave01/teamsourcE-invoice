# TS-Flow Sales, CRM & Inventory — Phase 0 Technical Plan

**Status:** Read-only architecture proposal. No application, database, auth, environment, or deployment changes are part of this phase.

## Verified repository baseline

- The current checkout is clean on `main` at `6e0da65`. The app is the existing React 18 + TypeScript + Vite project with React Router, TanStack Query, Supabase client/functions, Vercel API handlers, and existing shadcn/Radix UI primitives. No package is needed for the proposed work.
- Public routes include `/`, `/auth/login`, `/auth/signup`, `/auth/accept-invite`, `/auth/confirm`, `/api-docs`, `/sla`, `/privacy-policy`, and insights pages. Authenticated tenant routes are nested under `/app`; platform-admin routes are nested under `/admin` and require `super_admin`.
- Existing tenant pages include Dashboard, Customers, Products, Invoices, Reports, Team, Settings, Audit Logs, and Accounting setup/chart/journals. The shell and navigation are shared. There are no Sales/CRM routes, pages, hooks, migrations, or functions in the source tree.
- AuthContext loads an Active company membership and company-scoped roles. Existing roles are `company_admin`, `finance_officer`, `staff_user`, and platform `super_admin`. Existing data access relies on `is_company_member`, `can_manage_company`, and `can_manage_invoices`; team changes use the authenticated `tenant-admin` function. Do not treat client `companyId` or a UI check as authorization.
- The active database schema inspection exposes 13 public tables, including `companies`, `company_members`, `customers`, `products`, `invoices`, `invoice_lines`, `audit_logs`, and NRS tables. No CRM, sales, inventory, or accounting tables/functions were exposed by that inspection. Existing customer/product/invoice RLS is tenant-scoped: members read; finance officers/company admins manage customer/product/invoice data under `can_manage_invoices`; invoice lines inherit the invoice company scope.
- The source has Accounting screens/hooks and a frontend-only `appSchema.ts` extension, but the inspected database does not expose their referenced accounting objects. The archived accounting SQL draft explicitly says it is incompatible, unapproved, and not deployed; it must not be used to infer the live contract.
- The upload identifies a backend reference that does not match the backend currently available to this project session. Before any future migration or live data work, reconcile the app's active backend mapping with the intended existing TS-Flow project. This is a mapping discrepancy, not a request for a second project. Until resolved, treat the active schema inspection as the only observed schema and mark other claims unverified.
- Existing `customers` are the canonical customer/account records and contain company, identity, contact, address, TIN, and registration fields. `products` is the canonical catalogue with SKU, price, tax, unit, and NRS classification. Invoices and invoice lines own the existing compliance workflow. There are no verified leads, CRM contacts, deals, quotes, orders, stock balances/movements/reservations, warehouses, or payment allocation.
- Existing invoice creation is implemented in the frontend hook; it inserts the invoice and its lines separately. The existing NRS submit/sign workflow and invoice status state machine remain authoritative. A sales-order handoff must not call NRS or set compliance statuses and needs a reviewed, idempotent transactional creation contract rather than assuming two client writes are atomic.
- Existing tests use Vitest and Testing Library. Accounting/chart and invoice/auth/security regression tests provide patterns; no CRM tests exist.

## Proposed ownership model and ERD

```text
companies
  ├─ crm_leads ── crm_contacts (lead contacts)
  │      ├─ crm_activities
  │      └─ crm_deals ── crm_pipeline_stages ── crm_pipelines
  ├─ customers (existing canonical accounts) ── crm_contacts
  │      ├─ crm_deals
  │      ├─ sales_quotes ── sales_quote_versions ── sales_quote_lines
  │      │                           └─ sales_orders ── sales_order_lines
  │      └─ invoices (existing; add reviewed sales-order source link)
  ├─ products (existing canonical catalogue; add approved stock-tracking flag)
  ├─ inventory_locations ── inventory_balances
  │                         ├─ inventory_movements (append-only ledger)
  │                         └─ inventory_reservations ── sales_order_lines
  └─ sales_events (append-only, company-scoped transition history)
```

Every new tenant table has `company_id`, a UUID primary key, timestamps/actor fields as appropriate, company-scoped indexes, and explicit status constraints. For linked rows, prefer composite tenant-aware foreign keys (after validating/adding the necessary `(company_id,id)` unique keys) or an equally strict database trigger. Never allow a lead, product, quote, order, location, invoice, or contact from another company to be linked. User IDs remain plain UUIDs or use `public.profiles`; do not add new foreign keys to `auth.users`.

### Field-level proposal (all fields below are proposed, not live schema)

| Entity | Core fields and rules |
|---|---|
| `crm_leads` | `company_id`, organization/person name, contact name, email, phone, website, city/state/country, industry, source, status, owner user UUID, concise notes, converted customer ID/time, created/updated actor/time. Index by company/status/owner/created date. Duplicate matching is company-scoped and advisory; no silent merge or globally unique email. |
| `crm_contacts` | `company_id`, exactly one of `lead_id` or existing `customer_id`, name, title, email, phone, `is_primary`, active flag, timestamps. Enforce one primary contact per customer with a partial unique index; define lead conversion/link behavior before writes. Do not duplicate customer identity/address/TIN fields. |
| `crm_activities` | `company_id`, activity kind (call/email/meeting/task/follow-up/note), subject, due/completed timestamps, status, owner UUID, optional lead/deal/customer relations, outcome/notes, actor/timestamps. Use one activity timeline rather than a parallel free-form notes system. |
| `crm_pipelines`, `crm_pipeline_stages` | Company-owned pipeline and ordered stages, labels, active flag, probability only if adopted, and explicit open/won/lost classification. Seed defaults per tenant; never share mutable stages globally. Protect stage deletion/reordering once deals reference them. |
| `crm_deals` | `company_id`, title, optional lead/customer links (at least one), pipeline/stage, amount and ISO currency, expected close date, owner, source, notes, open/won/lost outcome, outcome reason and timestamps. Stage changes are append-only events. Pipeline value sums open deals, not invoices. |
| `sales_quotes`, `sales_quote_versions`, `sales_quote_lines` | Quote identity/number plus immutable issued versions. Each version snapshots customer, deal, issue/expiry, terms, status, transaction/base currencies, rate/direction/date/source, discounts/taxes/totals; lines snapshot product identity, UOM, quantity, unit price, discount, tax code/rate/amount and totals. Prior sent/accepted versions never change. Quote statuses: draft/sent/accepted/rejected/expired/cancelled. |
| `sales_orders`, `sales_order_lines` | Company-scoped order number, customer, accepted quote-version source (unique to prevent duplicate conversion), lifecycle, delivery/terms and immutable currency/FX snapshot. Lines snapshot product and all agreed commercial/tax values. Direct orders remain disabled until policy is approved. |
| `sales_events` | Company, typed entity and ID, action/from-to, actor UUID, timestamp, safe structured details. Append-only from application roles; only authorized transactional functions create transition events. Do not place credentials or unnecessary personal data in event details. |
| `inventory_locations`, `inventory_balances`, `inventory_movements`, `inventory_reservations` | Tenant-owned locations; per-location/product on-hand and reserved projection; immutable signed movement ledger with source, actor and reversal link; order-line reservations with reserved/fulfilled/released quantities and lifecycle. Lock balance rows inside transaction functions. Add `products.inventory_tracked BOOLEAN NOT NULL DEFAULT false` only after review; existing service products remain untracked by default. |
| `sales_fulfilments`, `sales_fulfilment_lines` | Dispatch/fulfilment header and line quantities, location, order-line link, actor/time, and reversal/return references. Physical stock issue is recorded in the same transaction as fulfilment and ledger movement. |
| Existing `invoices` | Proposed nullable `sales_order_id` source relation with company-aware integrity and a uniqueness/idempotency rule matching the approved partial-invoice policy. Never duplicate invoices or create a parallel invoice/signing model. |

## Permission matrix

**Observed current rules:** active company members may read customers/products/invoices; `company_admin` and `finance_officer` can manage those records through existing policy helpers. Company admins manage company/team roles. Staff have narrower invoice draft capabilities controlled by the existing invoice policy/state machine. `super_admin` is a platform role, not a tenant sales-writing role. No CRM permission model or sales roles are currently evidenced.

**Proposal to approve before Phase 1:**

| Capability | Company admin | Finance officer | Staff user | Super admin |
|---|---|---|---|---|
| Read tenant leads/deals/activities/quotes/orders | All | All | Read-only, subject to owner approval | No tenant access by role alone |
| Create/update leads, contacts, deals, activities | Manage | Read-only until approved | No writes until an explicit sales permission is approved | No tenant writes |
| Configure pipelines/stages and manage sensitive transitions | Yes | No | No | No |
| Create/issue quotes and manage orders | Yes | Yes only after owner approves this mapping | No writes by default | No |
| Confirm orders, reserve/release stock, fulfil | Yes | No by default; approve a narrower operational map | No | No |
| Stock adjustments, locations and reversal controls | Yes with reason/audit; optional second approval | No by default | No | No |
| Create invoice from eligible order | Existing invoice permission/state machine only; no direct status elevation | Existing invoice permission/state machine only | Existing draft-only scope only | No tenant write |

Do not extend the `app_role` enum or assign proposed sales roles silently. Phase 0 should settle whether the existing-role mapping is sufficient or whether a separate company-scoped permission catalog is needed. Platform support access must remain explicit, limited, and audited.

## Frontend route/page proposal

Add a Sales & CRM navigation group without replacing existing modules:

- `/app/sales/overview` — real company-scoped lead/deal/quote/order activity, empty/loading/error states.
- `/app/sales/leads`, `/app/sales/leads/new`, `/app/sales/leads/:id`, `/app/sales/leads/:id/edit`.
- `/app/sales/contacts` — contact management over `crm_contacts`, with existing customers as accounts.
- `/app/sales/deals` — list and board views; `/app/sales/deals/new`, `/app/sales/deals/:id`.
- `/app/sales/activities` — searchable due/completed activity timeline.
- `/app/sales/quotations`, `/app/sales/quotations/new`, `/app/sales/quotations/:id`.
- `/app/sales/orders`, `/app/sales/orders/:id`; invoice handoff appears only for eligible orders.
- `/app/sales/reports` — pipeline/quote/order/inventory metrics derived from source rows, not invoice-status assumptions.

Implementation should use the existing tenant shell, semantic tokens, shadcn/Radix controls, typed services/hooks, and TanStack Query cache keys including active `companyId`. Use existing Customers and Products screens for canonical records; do not create duplicate account/catalogue pages or fake demo data.

## Backend, RLS, RPC and migration sequence

1. **Phase 0 — this plan only:** reconcile the active backend mapping; verify live schema, applied migration ledger, grants, policies, functions, types, invoice atomicity, company base-currency source, and current role contracts. Produce reviewed ERD, field schema, state diagrams, permission matrix, route plan, risk list, and a verified/inferred/proposed appendix. No DDL or data writes.
2. **Phase 1 — CRM foundation:** reviewed migration for leads, contacts, activities, and immutable sales events; tenant indexes/FKs/RLS/grants; narrow CRUD/convert RPCs; real hooks/pages and duplicate-review flow; cross-tenant/role tests.
3. **Phase 2 — pipeline/deals:** pipeline/stage/deal schema, transactional stage changes and event log, list/board UI, pipeline reporting and role tests.
4. **Phase 3 — quotations:** quote/version/line schema, exact decimal calculations, server-side totals and status transitions, PDF/print, immutable versions. Quotes must have zero invoice/NRS/accounting side effects.
5. **Phase 4 — sales orders:** accepted quote-version conversion with a unique idempotency guard and transactional state/events. Keep orders draft-only until the inventory reservation contract is ready; never confirm stock-managed orders without transactional oversell protection.
6. **Phase 5 — inventory:** tracked-product marker, locations, balance projection, immutable movements, reservations and fulfilment. RPCs lock rows and prevent negative available stock; transfers are paired atomically; cancellation releases reservations; adjustments/returns use reasons and compensating entries.
7. **Phase 6 — invoice handoff:** reviewed company-scoped source link and atomic/idempotent RPC create the existing invoice plus lines from an eligible order, preserving approved customer/product/tax/currency values. Route into the existing invoice workflow; never set Signed/Validated/Submitted or call NRS from Sales.
8. **Phase 7 — reporting/release readiness:** reconciliation reports, tenant/role/concurrency regression, responsive/accessibility review, migration rollback plan, operational documentation and owner review.

For every new public table: create table, grant only the needed roles, enable RLS, then add role-scoped policies in that migration. Read policies require active tenant membership; write policies/RPCs verify `auth.uid()`, Active membership, company-scoped role, and every related row. Use `(select auth.uid())` in policies, index company/user/link columns, one policy per command/role set, fixed `search_path`, least-privilege execute grants, and no user-settable bypass flags. Use SECURITY INVOKER for reads where possible. Keep high-risk state transitions, conversions, money totals and stock operations inside transaction functions. Never rely on front-end company IDs for authority.

Assign dated migration filenames only after Phase 0 and approval. Draft/review each phase; do not apply any migration without explicit owner approval. Do not edit managed generated types; add only verified frontend type extensions until types are regenerated through the approved workflow.

## End-to-end workflow and multi-currency rules

1. Capture a lead; detect likely same-company duplicates and let a user review candidates. A lead is not billable and cannot be invoiced.
2. Qualify it; explicitly link to an existing customer or create exactly one customer in an authorized transaction. Preserve lead source and conversion event. Do not silently merge/create duplicates.
3. Create a deal linked to the lead/customer and a company-owned pipeline stage. Every transition records actor/time and won/lost reason.
4. Create a quotation from the deal/customer and catalogue; calculate tax/discount and preserve a version snapshot. Send/accept/reject explicitly. No IRN, NRS validation/signing/submission, invoice status change, stock reservation/decrement, or journal posting occurs.
5. Convert an accepted quote version to one order idempotently. Order confirmation reserves tracked stock only after Phase 5 is active; fulfilment physically issues stock through a transactional movement. Services do not reserve stock.
6. Hand off an eligible order once to the existing invoice creation path with source linkage. Existing numbering, permissions, state machine, NRS payload/signing/QR/IRN handling remain authoritative. Payment allocation and automatic journals remain out of scope.

Use the company's authoritative base currency, not a global NGN assumption. Its source is not verified in the active schema inspection; resolve this before quote/order implementation. For each quote/order version persist transaction currency, base-currency snapshot, rate value, effective date/source, declared direction (proposed: base-currency units per 1 transaction-currency unit), document-currency totals and stored base equivalents using an explicit precision/rounding policy. Do not silently fetch rates, modify issued snapshots, or retroactively revalue old documents. Verify existing invoice `exchange_rate` direction before handoff; do not assume it matches the proposed sales convention.

## Acceptance, risks and regression checklist

- Resolve the active-backend mismatch and verify source-vs-deployed schema before any implementation. The current session cannot verify the upload's referenced backend or its asserted accounting tables.
- Approve role mapping and whether sales-specific permissions are needed; otherwise least-privilege staff behavior is undefined.
- Decide duplicate matching/merge rules, lead conversion policy, stage customization, quote approval/sign-off, direct orders, partial orders/invoicing, stock allocation across locations, fractional quantities, service tracking, returns, adjustments, and separate-approver policy.
- Confirm company base-currency source, FX direction/provider/manual rate policy, decimal precision and rounding. Align invoice source linkage with invoice number/idempotency behavior.
- Test cross-company IDs at every FK/RPC; inactive/invited/disabled membership; every current role; retries and duplicate conversions; quote version immutability and zero NRS/invoice side effects; balanced exact monetary totals; concurrent reservations and no overselling; reservation release; atomic transfers/fulfilment/reversal; invoice handoff idempotency; migration rollback and compatibility.
- Regression-check auth/invitations/idle session, tenant shell, customer/product CRUD, invoice creation/edit/state machine, NRS submit/sign/QR, accounting routes, and existing tests. No production NRS actions or business data should be used for tests.

**Not run for this planning-only task:** tests, lint, typecheck, build, migrations, data writes, deployment, or publish. Implementation begins only after the owner reviews this plan and the backend/schema discrepancy is resolved.