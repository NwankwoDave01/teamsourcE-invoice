# TS-Flow NRS Invoice API Reference

**Document version:** 1.3.0
**Documentation date:** 23 December 2026
**Integration role:** NRS System Integrator (SI) - Validate, Sign and supporting invoice operations
**Platform:** TS-Flow E-Invoicing
**Public documentation route:** `/api-docs`

## 1. Overview

TS-Flow is a TeamSource ERP e-invoicing module integrated with the Nigeria Revenue Service (NRS) e-Invoicing platform. In the SI workflow, TS-Flow creates and maintains the invoice record in the ERP, prepares the invoice data in the NRS JSON structure, validates the payload with NRS, and submits the same mapped payload for NRS signing. Following a successful signing response, TS-Flow generates the QR code from the taxpayer's NRS cryptographic material and renders the downloadable PDF.

### Scope boundary

The public API reference documents six NRS invoice operations:

- **Validate IRN:** `POST /api/v1/invoice/irn/validate`.
- **Validate invoice:** `POST /api/v1/invoice/validate`.
- **Sign invoice:** `POST /api/v1/invoice/sign`.
- **Update invoice:** `PATCH /api/v1/invoice/update/{IRN}`.
- **Confirm invoice:** `GET /api/v1/invoice/confirm/{IRN}`.
- **Download invoice:** `GET /api/v1/invoice/download/{IRN}`.

NRS classifies the four additional operations under its Access Point Provider (APP) documentation or technical description. They are included here alongside the existing Validate Invoice and Sign Invoice operations so integrators can consult the complete endpoint set.

**ERP create:** TS-Flow creates the invoice record internally. The NRS invoice submission operation documented in this workflow is `POST /api/v1/invoice/sign`; this reference does not invent a separate NRS `POST /invoice/create` endpoint.

**Implementation boundary:** the routes and examples below describe direct NRS upstream endpoints. Their inclusion in this documentation does not imply that TS-Flow currently exposes a local proxy endpoint for each NRS operation.

## 2. Environments and authentication

| Environment | Base URL | Purpose |
|---|---|---|
| Sandbox | `https://sandbox.einvoice.nrs.gov.ng` | Integration testing |
| Production | `https://einvoice.nrs.gov.ng` | Live transactions |

All requests use HTTPS and the NRS-issued API credentials.

| Header | Requirement |
|---|---|
| `Accept` | Select `application/json` or `application/xml` for the response format supported by the operation. |
| `x-api-key` | NRS-issued API key; required |
| `x-api-secret` | NRS-issued API secret; required |
| `Content-Type` | Match the request body format: `application/json` or `application/xml`. |

NRS publishes XML and JSON representations for Update, Confirm, and Download. This reference shows the verified JSON response examples and includes XML examples where useful; use the media type selected for your integration.

Credentials and taxpayer cryptographic material must remain server-side. Do not include real keys, secrets, or private key material in API documentation or browser code. Staging/Sandbox credentials must not be reused in Production.

## 3. ERP invoice payload and NRS schema mapping

TS-Flow builds the NRS invoice request in the `nrs-submit` Edge Function. The function constructs one mapped JSON object, sends it to the NRS Validate operation, and sends that same object to the Sign operation only after validation succeeds.

The example at `examples/nrs-invoice-request-mapped-from-erp.json` is the actual TS-Flow ERP invoice `INV-2026-000105`, issued 17 December 2026, with IRN `INV2026000105-A66F5328-20261217` and NRS Business ID `57d0935f-5328-4476-9fbf-100c616e4358`. It reflects the mapped request for the invoice recorded as successfully signed in the NRS Sandbox.

### NRS mandatory fields

The following fields are marked mandatory in the NRS System Integrator invoice schema:

| Field | Purpose |
|---|---|
| `business_id` | NRS-assigned business identifier |
| `irn` | Invoice Reference Number |
| `issue_date` | Invoice issue date |
| `invoice_type_code` | NRS invoice type code |
| `invoice_kind` | Supplier/buyer transaction classification |
| `document_currency_code` | Invoice currency |
| `tax_currency_code` | Tax currency |
| `accounting_supplier_party` | Supplier party |
| `tax_total` | Tax totals and category breakdown |
| `legal_monetary_total` | Invoice monetary totals |
| `invoice_line` | Invoice line items |

The published NRS schema marks `accounting_customer_party` as optional at the top level. TS-Flow currently includes the customer party in its outbound payload. When supplied, its party and address data must be complete and valid for the NRS schema.

### Outbound field sequence

The OpenAPI request schema and actual invoice JSON example follow the NRS System Integrator invoice field sequence for the fields emitted by the current TS-Flow builder:

1. `business_id`
2. `irn`
3. `issue_date`
4. `due_date`
5. `issue_time`
6. `invoice_type_code`
7. `invoice_kind`
8. `payment_status`
9. `note`
10. `tax_point_date`
11. `document_currency_code`
12. `tax_currency_code`
13. `accounting_cost`
14. `buyer_reference`
15. `accounting_supplier_party`
16. `actual_delivery_date`
17. `payment_means`
18. `payment_terms_note`
19. `tax_total`
20. `legal_monetary_total`
21. `invoice_line`
22. `accounting_customer_party`

The customer party is placed after `invoice_line`, as specified in the NRS schema. Optional NRS fields not currently emitted by the live TS-Flow builder are not represented as supported outbound fields in this TS-Flow request contract.

JSON object property order is not normally significant to JSON parsing. The sequence is nevertheless kept aligned with the published NRS schema to make the request auditable and to avoid confusion when comparing payloads with NRS documentation.

### ERP-only fields

ERP payment history and internal metadata are not part of the current NRS Validate/Sign request. Examples include:

- `payment_events`
- `payment_summary`
- `customization_id`
- Internal party, address, and database UUID fields
- Internal bank-account, journal, and accounting references

These values must not be added to the NRS request unless the NRS schema explicitly defines them and the integration is deliberately updated to send them.

### Goods and services invoice-line classification

NRS v1.1 requires the applicable classification pair for each invoice line:

| Line represents | Required fields | NRS limit |
|---|---|---|
| Good | `hsn_code`, `product_category` | HSN code: maximum 7 characters; product category: maximum 255 characters |
| Service | `isic_code`, `service_category` | ISIC code: exactly 4 digits; service category: maximum 255 characters |

A goods line must contain the goods pair. A service line must contain the service pair. The unused pair is omitted; empty strings are not used as substitutes for missing classifications.

Every line also contains its quantity, line extension amount, item details, and price. The live TS-Flow builder emits the line-level discount and fee fields as part of its mapped line structure.

### Tax totals

Each tax subtotal contains `taxable_amount`, `tax_amount`, and `tax_category`. The tax category contains its NRS category `id` and `percent`. ERP-only tax summary fields are not copied into the NRS tax subtotal.

### Invoice type and transaction classification

`invoice_type_code` identifies the NRS invoice document type. For example, `381` represents a Commercial Invoice. The value must be a supported NRS invoice type code.

`invoice_kind` is a separate transaction classification and must be one of `B2C`, `B2B`, `B2G`, or `G2B`. It does not indicate whether an invoice line represents goods or services.

### Request example

The file `examples/nrs-invoice-request-mapped-from-erp.json` contains the actual mapped invoice data for ERP invoice `INV-2026-000105` (IRN `INV2026000105-A66F5328-20261217`). The field order follows NRS v1.1 for the fields emitted by the TS-Flow `nrs-submit` builder.

The successful submission record stores the NRS response summary; it is not a raw archived HTTP request body. The same mapped payload object is used for Validate and Sign.
## 4. Invoice lifecycle API reference

The invoice schema supports XML and JSON. The four additional operations below are direct NRS upstream endpoints. NRS publishes JSON and XML tabs for Update, Confirm, and Download; both formats are shown where useful. JSON examples are normalized to valid JSON (the published Confirm code sample contains a trailing comma).

### 4.1 Validate IRN

`POST /api/v1/invoice/irn/validate`

Purpose: validate that the supplied invoice reference, NRS business ID, and IRN form a valid IRN combination. This is separate from validating the complete invoice payload.

Request example (NRS/FIRS technical description):

```json
{
  "invoice_reference": "INV-2026-000105",
  "business_id": "57d0935f-5328-4476-9fbf-100c616e4358",
  "irn": "INV2026000105-A66F5328-20261217"
}
```

Successful response example:

```json
{
  "code": 200,
  "data": {
    "ok": true
  }
}
```

The IRN is taxpayer-specific and follows the NRS format `invoice number-service ID-YYYYMMDD`. Use the NRS-issued Business ID and Service ID for the same taxpayer. The request values above are the actual invoice reference, NRS Business ID and IRN recorded for this Sandbox invoice.

### 4.2 Validate invoice

`POST /api/v1/invoice/validate`

Purpose: ask NRS to validate the full invoice schema and business rules before signing. The request body is the mapped invoice JSON.

Successful response example (existing NRS documentation; unchanged):

```json
{
  "status": true,
  "message": "success"
}
```

TS-Flow stops the signing step when validation fails or returns a non-success HTTP response. Validation issues must be corrected before proceeding.

### 4.3 Sign invoice

`POST /api/v1/invoice/sign`

Purpose: submit the same validated invoice payload to NRS for cryptographic signing.

Successful response recorded for the documented Sandbox invoice `INV2026000105-A66F5328-20261217` (HTTP 201):

```json
{
  "code": 201,
  "data": {
    "ok": true
  }
}
```

TS-Flow treats an ambiguous failure after signing has started as an unknown outcome and requires reconciliation against the IRN before any retry. Do not blindly repeat a sign request after a timeout or uncertain upstream response.

### 4.4 Update invoice payment status

`PATCH /api/v1/invoice/update/{IRN}`

Purpose: update the payment status recorded against an existing invoice. The NRS endpoint page documents the XML element names `PaymentStatus`, `Amount`, and `Reference`. The NRS API changelog additionally publishes this JSON request shape.

JSON request example (partial payment; from the April 2026 NRS changelog):

```json
{
  "payment_status": "PARTIAL",
  "reference": "payment_reference_or_note",
  "amount": 4000
}
```

XML request example (as shown on the NRS Update page):

```xml
<UpdateInvoice>
  <PaymentStatus>REJECTED</PaymentStatus>
  <Amount>4000</Amount>
  <Reference>payment_reference_or_note</Reference>
</UpdateInvoice>
```

Supported payment statuses are `PENDING`, `PAID`, `REJECTED`, and `PARTIAL`. Use `PARTIAL` when only part of the invoice amount has been received; include the amount for a partial payment. When the invoice is fully paid, update it to `PAID` and omit the amount. The `reference` is optional.

Successful JSON response example (NRS JSON tab):

```json
{
  "code": 200,
  "data": {
    "ok": true
  }
}
```

The XML tab returns the equivalent `<Response><code>200</code><data><ok>true</ok></data></Response>` structure.

### 4.5 Confirm invoice

`GET /api/v1/invoice/confirm/{IRN}`

Purpose: retrieve the invoice's issue date, due date, sync date, payment status, transmission status, and delivery status. Supply the IRN in the path; no request body is required.

Successful JSON response example (NRS JSON tab; the code sample is normalized by removing its trailing comma):

```json
{
  "code": 200,
  "data": {
    "issue_date": "2024-05-14",
    "due_date": "2024-06-14",
    "sync_date": "2024-07-23",
    "payment_status": "PENDING",
    "transmitted": false,
    "delivered": true
  }
}
```

The XML tab returns the same fields as XML elements. The NRS field table shows a different illustrative `sync_date` (2024-07-14); the response example itself uses 2024-07-23, which is the value reproduced above.

Read `transmitted` and `delivered` independently. A successful HTTP response means NRS returned the status record; it does not mean the invoice has been transmitted or delivered.

### 4.6 Download invoice

`GET /api/v1/invoice/download/{IRN}`

Purpose: retrieve the encrypted invoice representation stored by NRS. Supply the IRN in the path; no request body is required.

Successful JSON response example (NRS JSON tab; the encrypted data is abbreviated in the source example):

```json
{
  "code": 200,
  "data": {
    "iv_hex": "7a315656674838902736c43436763572209",
    "pub": "g5nSzZwj4bdvw668292ypyNTA",
    "data": "FLPzg3aMqR-Rvm7mNDXSZvYfiU0m7QgReEJjJiLncC81vj-jsGbQi4vy................"
  }
}
```

The XML tab exposes the equivalent fields as XML elements.

This response is encrypted invoice data, not a PDF. NRS documents AES-256-CFB decryption with the returned IV and Base64URL-decoded ciphertext. Its published decryption guide derives the decryption key by concatenating the returned `pub` value with the first UUID segment of the NRS API key. Perform decryption only in a trusted server-side environment; never place the API key or derived key in browser code, logs, or public documentation.

## 5. NRS reference data API

TS-Flow's current synchronizer reads the following six NRS resources:

| Resource | NRS path | Use |
|---|---|---|
| Currencies | `GET /api/v1/invoice/resources/currencies` | Currency codes and display metadata |
| Invoice types | `GET /api/v1/invoice/resources/invoice-types` | `invoice_type_code` |
| Payment means | `GET /api/v1/invoice/resources/payment-means` in current TS-Flow source | `payment_means_code` |
| Tax categories | `GET /api/v1/invoice/resources/tax-categories` | Tax category codes |
| HS codes | `GET /api/v1/invoice/resources/hs-codes` | Product classification |
| Service codes | `GET /api/v1/invoice/resources/services-codes` | Service classification |

**Payment-means path discrepancy:** the current TS-Flow `nrs-sync` implementation uses the hyphenated `/payment-means` path. The current NRS public resource page displays `/payment_means` with an underscore. This is explicitly recorded here for reconciliation with NRS; the two paths must not be assumed interchangeable without confirmation.

NRS added `GET /api/v1/invoice/resources/invoice-quantity-codes` in its April 2026 changelog to standardize `price_unit` values. It is documented in this reference as an official NRS resource, but it is not included in the current TS-Flow six-resource sync list.

The response examples in ReDoc are excerpts from the official NRS resource pages. Reference catalogues change; integrators should retrieve the full current list from the relevant resource endpoint instead of treating example entries as exhaustive.

## 6. Signed invoice and PDF verification

The documented Sandbox invoice is `INV2026000105-A66F5328-20261217` (ERP invoice `INV-2026-000105`). The TS-Flow development record confirms:

- Invoice status: `Signed`
- Submission status: `signed`
- NRS signing response: HTTP `201`, `data.ok = true`
- NRS signing timestamp: `2026-12-17 08:42:28 UTC`
- Invoice total: NGN 215,000.00
- Payment status: `Pending`; amount paid NGN 0.00; balance due NGN 215,000.00

The QR image in the documentation is the PNG stored in TS-Flow for this exact signed invoice IRN. The NRS Download operation returns encrypted invoice data, not a PDF; TS-Flow generates its PDF separately.
## 7. Integration workflow and error handling

1. Create the invoice in TS-Flow and validate company/customer data.
2. Generate the invoice reference and IRN using the correct NRS Business ID, Service ID, and invoice issue date.
3. Call Validate IRN to check the invoice reference, business ID, and IRN combination.
4. Build the complete NRS invoice payload, including the applicable goods or service classification pair and the required party/address fields for the invoice schema.
5. Retrieve current NRS reference data required by the invoice payload.
6. Submit the mapped invoice body to Validate.
7. Only after validation succeeds, submit the same mapped body to Sign.
8. Use Confirm to read NRS payment/transmission/delivery status, Download when an encrypted NRS invoice copy is needed, and Update when the payment status reported to NRS changes.
9. Keep TS-Flow's own QR/PDF generation separate from the encrypted NRS Download response.

For validation failures, stop before signing and correct the returned validation issues. For authentication failures, verify the environment and matching API key/secret pair. For timeouts or ambiguous errors after signing starts, reconcile by IRN before retrying. Never log API secrets, private cryptographic material, or full taxpayer response bodies unnecessarily.

## 8. Version history

| Version | Date | Change |
|---|---|---|
| 1.0.0 | 11 Dec 2026 | Initial consolidated reference for invoice validation, signing, reference data, and QR/PDF evidence. |
| 1.1.0 | 16 Dec 2026 | Added Validate IRN, Update, Confirm, and Download endpoint documentation; corrected goods/service classification requirements and NRS response examples. |
| 1.2.0 | 17 Dec 2026 | Replaced the invoice specimen with the signed Sandbox service invoice; aligned service-line schema with ERP empty unused classification fields; corrected payment and QR evidence. |
| 1.3.0 | 23 Dec 2026 | Aligned the outbound request contract and actual signed Sandbox invoice example with the TS-Flow builder and NRS v1.1 field sequence; excluded ERP-only fields not sent by the mapper.

## Official references

- NRS API documentation: https://einvoice.nrs.gov.ng/docs/introduction
- Authentication: https://einvoice.nrs.gov.ng/docs/authentication
- Environments: https://einvoice.nrs.gov.ng/docs/environments
- IRN generation: https://einvoice.nrs.gov.ng/docs/system-integrator/generate-irn
- Validate IRN: NRS/FIRS Technical Description, Access Point Provider section (NIBSS-hosted PDF), https://docs-ninvoicex.nibss-plc.com.ng/assets/FIRS-eInvoice-brochure.pdf
- Invoice schema: https://einvoice.nrs.gov.ng/docs/system-integrator/invoice-schema
- Invoice-line goods/service classification: https://einvoice.nrs.gov.ng/docs/system-integrator/invoice-schema/invoice-line?version=1.1
- Sign invoice: https://einvoice.nrs.gov.ng/docs/access-point-providers/sign?version=1.1
- Update invoice: https://einvoice.nrs.gov.ng/docs/access-point-providers/update?version=1.1
- Confirm invoice: https://einvoice.nrs.gov.ng/docs/access-point-providers/confirm?version=1.1
- Download invoice and decryption guide: https://einvoice.nrs.gov.ng/docs/access-point-providers/download?version=1.1
- QR code generation: https://einvoice.nrs.gov.ng/docs/system-integrator/qr-code
- Currencies: https://einvoice.nrs.gov.ng/docs/resources/get-currencies
- Invoice types: https://einvoice.nrs.gov.ng/docs/resources/get-invoice-type
- Payment means: https://einvoice.nrs.gov.ng/docs/resources/get-payment-means
- Tax categories: https://einvoice.nrs.gov.ng/docs/resources/get-tax-categories
- HS/product codes: https://einvoice.nrs.gov.ng/docs/resources/get-products-codes
- Service codes: https://einvoice.nrs.gov.ng/docs/resources/get-service-codes
- Invoice quantity codes: https://einvoice.nrs.gov.ng/docs/resources/invoice-quantity-codes
- API changelog (partial payments): https://einvoice.nrs.gov.ng/changelog
