# TS-Flow NRS Invoice API Reference

**Document version:** 1.2.0
**Documentation date:** 17 December 2026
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

The primary example is the ERP invoice supplied for this documentation: **IRN `INV2026000105-A66F5328-20261217`**, issued **2026-12-17**. The public sample preserves the ERP file's original top-level field names and nesting; only direct contact and taxpayer identifiers are redacted. The exact unredacted JSON is retained in the source upload; the public sample redacts taxpayer contact details, taxpayer IDs, street addresses, and internal UUIDs.

### NRS mandatory fields

The current NRS invoice/sign schema identifies the following top-level data as mandatory:

| NRS field (TS-Flow JSON) | Value from ERP invoice | Purpose |
|---|---|---|
| `business_id` | `{{BUSINESS_ID}}` | NRS-registered business identifier |
| `irn` | `INV2026000105-A66F5328-20261217` | Unique invoice reference number |
| `issue_date` | `2026-12-17` | Invoice issue date |
| `invoice_type_code` | `381` | NRS invoice type code (381 = Commercial Invoice) |
| `invoice_kind` | `B2B` | Transaction classification |
| `document_currency_code` | `NGN` | Invoice currency |
| `tax_currency_code` | `NGN` | Tax currency |
| `accounting_supplier_party` | TeamSource Institute | Seller details |
| `tax_total` | NGN 15,000.00 | Tax totals and category breakdown |
| `legal_monetary_total` | NGN 215,000.00 payable | Invoice monetary totals |
| `invoice_line` | 1 line item | Line-level goods/services details |

`accounting_customer_party`, `due_date`, `payment_status`, `payment_means`, `actual_delivery_date`, and other fields are included in the supplied invoice. The NRS page identifies the customer party as optional in the published sign field table; TS-Flow includes it for this B2B transaction.

### ERP fields that are not part of the current outbound validate/sign mapper

The ERP may also contain `payment_events`, `payment_summary`, party/address UUIDs, and `customization_id`; these are ERP-side structures and are not copied wholesale into the NRS invoice request. The NRS line-classification properties `hsn_code`, `product_category`, `isic_code`, and `service_category` are not generic ERP-only fields: the appropriate pair must be present in each outbound invoice line according to whether the line represents a good or a service. `payment_status` is an NRS invoice field; payment-event history and payment summaries remain separate ERP records.

### Goods and services invoice-line classification

NRS v1.1 makes the line classification conditional:

| Line represents | Required NRS line fields | NRS limit |
|---|---|---|
| Good | `hsn_code`, `product_category` | HSN code: 7 characters maximum; product category: 255 characters maximum |
| Service | `isic_code`, `service_category` | ISIC code: exactly 4 digits; service category: 255 characters maximum |

Do not require HSN fields on a service line or ISIC fields on a goods line. Every line still requires its quantity, line extension amount, item details, and price. The current specimen is a service line using ISIC `6311` and service category `Data processing, hosting and related activities`. Empty `hsn_code` and `product_category` keys are retained because they are present in the ERP export; they are not treated as an active goods classification.

Service invoice line from the signed Sandbox specimen:

```json
{
  "isic_code": "6311",
  "service_category": "Data processing, hosting and related activities",
  "invoiced_quantity": 1,
  "line_extension_amount": 200000,
  "item": {
    "name": "E-invoicing",
    "description": "E-invoicing"
  },
  "price": {
    "price_amount": 200000,
    "base_quantity": 1,
    "price_unit": "HUR"
  }
}
```

These values match the service line in the published signed Sandbox specimen. Integrators must still select the correct ISIC code and service category for the service actually supplied.
### Field notes

- `irn` follows the NRS format: invoice number + 8-character Service ID + invoice issue date as `YYYYMMDD`, separated by hyphens.
- `invoice_type_code` `381` is shown by the NRS resource list as Commercial Invoice.
- `invoice_kind` classifies the supplier/buyer transaction and must be one of `B2C`, `B2B`, `B2G`, or `G2B`; this specimen is `B2B`. It is independent of the line-level goods/service classification: goods use `hsn_code` and `product_category`, while services use `isic_code` and `service_category`.
- The current specimen is a service invoice line: ISIC code `6311`, service category `Data processing, hosting and related activities`, quantity `1`, unit price NGN 200,000.00, and unit code `HUR`. The ERP export also contains empty `hsn_code` and `product_category` keys; the OpenAPI schema permits these empty unused fields while still requiring a non-empty classification pair for the applicable line type.
- VAT is `7.5%` under `STANDARD_VAT`.
- The ERP record shows `payment_status` `PENDING`, amount paid NGN 0.00, and balance due NGN 215,000.00.

### Request example used by the API reference

`examples/nrs-invoice-request-mapped-from-erp.json` is an ERP-mapped documentation specimen derived from the ERP JSON (`INV-2026-000105`, IRN `INV2026000105-A66F5328-20261217`) and the field mapping in the current TS-Flow `nrs-submit` source, not an archived raw HTTP request body. Its NRS fields are ordered to match the official NRS v1.1 schema sequence (Cards 1.1–1.35: `accounting_supplier_party` at 1.23 before `actual_delivery_date` at 1.28, and `accounting_customer_party` at 1.35 after `invoice_line` at 1.34). ERP-export extensions (`customization_id`, `payment_summary`, party `id`, `postal_address_id`, postal-address `id`, and `TaxCategoryPercent`) are preserved separately from official NRS schema fields, and redacted placeholders (`00000000-0000-4000-8000-000000000000`, `REDACTED`, `redacted@example.invalid`) are retained. Key ordering alone does not make a payload NRS-compliant (for example, the public specimen retains `lga: null` on the supplier `postal_address`). The same mapped object is used for Validate and Sign.

## 4. Invoice lifecycle API reference

The invoice schema supports XML and JSON. The four additional operations below are direct NRS upstream endpoints. NRS publishes JSON and XML tabs for Update, Confirm, and Download; both formats are shown where useful. JSON examples are normalized to valid JSON (the published Confirm code sample contains a trailing comma).

### 4.1 Validate IRN

`POST /api/v1/invoice/irn/validate`

Purpose: validate that the supplied invoice reference, NRS business ID, and IRN form a valid IRN combination. This is separate from validating the complete invoice payload.

Request example (NRS/FIRS technical description):

```json
{
  "invoice_reference": "INV-2026-000105",
  "business_id": "{{BUSINESS_ID}}",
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

The IRN is taxpayer-specific and follows the NRS format `invoice number-service ID-YYYYMMDD`. Use the NRS-issued Business ID and Service ID for the same taxpayer. The sample placeholders are not live Sandbox credentials or invoice records.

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

The documented Sandbox specimen is invoice `INV2026000105-A66F5328-20261217` (ERP invoice `INV-2026-000105`). A read-only check of the development TS-Flow database recorded:

- Invoice status: `Signed`
- Submission status: `signed`
- NRS signing response: HTTP `201`, `data.ok = true`
- NRS signing timestamp: `2026-12-17 08:42:28 UTC`
- Invoice total: NGN 215,000.00
- Payment status: `Pending`; amount paid NGN 0.00; balance due NGN 215,000.00

The QR image displayed in the public documentation is the PNG image stored in TS-Flow for this exact signed invoice IRN. It is served as a static documentation asset and is not the encrypted QR payload or a QR image from the earlier December 10 specimen. The NRS Download response remains encrypted invoice data, not a PDF.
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
