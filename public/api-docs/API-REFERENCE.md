# TS-Flow NRS System Integrator API Reference

**Document version:** 1.0.0  
**Documentation date:** 11 December 2026  
**Integration role:** NRS System Integrator (SI) - Validate and Sign  
**Platform:** TS-Flow E-Invoicing  
**Public documentation route:** `/api-docs`

## 1. Overview

TS-Flow is a TeamSource ERP e-invoicing module integrated with the Nigeria Revenue Service (NRS) e-Invoicing platform. In the SI workflow, TS-Flow creates and maintains the invoice record in the ERP, prepares the invoice data in the NRS JSON structure, validates the payload with NRS, and submits the same mapped payload for NRS signing. Following a successful signing response, TS-Flow generates the QR code from the taxpayer's NRS cryptographic material and renders the downloadable PDF.

### Scope boundary

- **ERP create:** invoice creation takes place inside TS-Flow; the current SI documentation does not identify a separate NRS `Create Invoice` operation.
- **NRS validate:** `POST /api/v1/invoice/validate`.
- **NRS sign:** `POST /api/v1/invoice/sign`.
- **QR and PDF:** generated and stored by TS-Flow after NRS signing succeeds.
- **NRS download:** `GET /api/v1/invoice/download/{IRN}` is documented under the NRS Access Point Provider (APP) interface. It is not part of the TS-Flow SI validate-and-sign flow.

## 2. Environments and authentication

| Environment | Base URL | Purpose |
|---|---|---|
| Sandbox | `https://sandbox.einvoice.nrs.gov.ng` | Integration testing |
| Production | `https://einvoice.nrs.gov.ng` | Live transactions |

All requests use HTTPS and the NRS-issued API credentials.

| Header | Requirement |
|---|---|
| `Accept` | `application/json` |
| `x-api-key` | NRS-issued API key; required |
| `x-api-secret` | NRS-issued API secret; required |
| `Content-Type` | `application/json` for POST requests |

Credentials and taxpayer cryptographic material must remain server-side. Do not include real keys, secrets, or private key material in API documentation or browser code. Staging/Sandbox credentials must not be reused in Production.

## 3. ERP invoice payload and NRS schema mapping

The primary example is the exact ERP invoice supplied for this documentation: **IRN `INV202600078-A66F5328-20261210`**, issued **2026-12-10**. The public sample preserves the ERP file's original top-level field names and nesting; only direct contact and taxpayer identifiers are redacted. The exact unredacted JSON is retained separately in `nrs-review-only/source/` and is not intended for public hosting.

### NRS mandatory fields

The current NRS invoice/sign schema identifies the following top-level data as mandatory:

| NRS field (TS-Flow JSON) | Value from ERP invoice | Purpose |
|---|---|---|
| `business_id` | `57d0935f-5328-4476-9fbf-100c616e4358` | NRS-registered business identifier |
| `irn` | `INV202600078-A66F5328-20261210` | Unique invoice reference number |
| `issue_date` | `2026-12-10` | Invoice issue date |
| `invoice_type_code` | `381` | NRS invoice type code (381 = Commercial Invoice) |
| `invoice_kind` | `B2B` | Transaction classification |
| `document_currency_code` | `NGN` | Invoice currency |
| `tax_currency_code` | `NGN` | Tax currency |
| `accounting_supplier_party` | TeamSource Institute | Seller details |
| `tax_total` | NGN 7,500.00 | Tax totals and category breakdown |
| `legal_monetary_total` | NGN 107,500.00 payable | Invoice monetary totals |
| `invoice_line` | 1 line item | Line-level goods/services details |

`accounting_customer_party`, `due_date`, `payment_status`, `payment_means`, `actual_delivery_date`, and other fields are included in the supplied invoice. The NRS page identifies the customer party as optional in the published sign field table; TS-Flow includes it for this B2B transaction.

### ERP fields that are not part of the current outbound validate/sign mapper

The source JSON also contains `payment_events`, `payment_summary`, party/address UUIDs, `customization_id`, `isic_code`, and `service_category`. These are preserved in the ERP export example. The current `nrs-submit` builder does not forward those properties as-is in the NRS validate/sign request. Payment status itself is mapped to the NRS field; this invoice's NRS-side payment status is `PAID`.

### Field notes

- `irn` follows the NRS format: invoice number + 8-character Service ID + invoice issue date as `YYYYMMDD`, separated by hyphens.
- `invoice_type_code` `381` is shown by the NRS resource list as Commercial Invoice.
- `invoice_kind` is `B2B`. NRS lists B2C, B2B, B2G and G2B classifications in its changelog.
- The line uses `hsn_code` `5913.00`, quantity `1`, unit price NGN 100,000.00, and unit code `EA`.
- VAT is `7.5%` under `STANDARD_VAT`.
- The ERP record shows a paid amount of NGN 107,500.00, zero balance due, and `payment_status` `PAID`.

### Request example used by the API reference

`examples/nrs-invoice-request-mapped-from-erp.json` is a mapped example derived from the actual ERP JSON and the field mapping in the current TS-Flow `nrs-submit` source. It is not presented as a network capture: the successful submission record stores the NRS response summary, not a raw archived HTTP request body. The same mapped object is used for Validate and Sign.

## 4. Invoice lifecycle API reference

### 4.1 Validate invoice

`POST /api/v1/invoice/validate`

Purpose: ask NRS to validate the invoice schema and business rules before signing. The request body is the mapped invoice JSON.

Successful response example (NRS documentation):

```json
{
  "status": true,
  "message": "success"
}
```

TS-Flow stops the signing step when validation fails or returns a non-success HTTP response. Validation failures should be corrected before proceeding.

### 4.2 Sign invoice

`POST /api/v1/invoice/sign`

Purpose: submit the same validated invoice payload to NRS for cryptographic signing.

Successful response recorded for this invoice (HTTP 201):

```json
{
  "code": 201,
  "data": {
    "ok": true
  }
}
```

TS-Flow treats an ambiguous failure after signing has started as an unknown outcome and requires reconciliation against the IRN before any retry. Do not blindly repeat a sign request after a timeout or uncertain upstream response.

### 4.3 Create and download operations

There is no separate NRS SI create endpoint in the current validate-and-sign integration documented here. Invoice creation occurs in TS-Flow; TS-Flow generates the IRN before validation.

NRS documents `GET /api/v1/invoice/download/{IRN}` under APP APIs. The documented response contains encrypted invoice fields (`iv_hex`, `pub`, and encrypted `data`). This operation is included in the OpenAPI reference as an APP boundary note only; TS-Flow's SI workflow generates its own visual PDF after signing and does not claim to implement the NRS APP download service.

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

## 6. Signed invoice QR and PDF verification

NRS QR generation guidance requires the taxpayer's public key and certificate from the NRS dashboard. The signing workflow prepares an object containing the IRN with a Unix timestamp suffix and the certificate, encrypts it with the taxpayer public key using RSAES-PKCS1-v1_5, Base64-encodes the encrypted bytes, and renders that Base64 value as the QR code.

TS-Flow performs this QR generation after NRS confirms signing. The QR displayed in the ReDoc page and the NRS review visual specimen was regenerated from the exact encrypted QR payload stored for invoice `INV202600078-A66F5328-20261210`. A read-only database check confirmed:

- Invoice status: `Signed`
- Submission status: `signed`
- NRS signing response: HTTP `201`, `data.ok = true`
- NRS signing timestamp: `2026-12-10 10:48:53.664 UTC`
- Stored encrypted QR payload: present
- Generated image decodes to the same stored encrypted payload

The QR image is not a decorative placeholder or a QR generated from a different invoice. The one-page visual evidence specimen is generated from the ERP JSON supplied for this IRN and the corresponding stored QR artifact.

## 7. Integration workflow and error handling

1. Create the invoice in TS-Flow and validate company/customer data.
2. Build the NRS invoice payload using the required business ID, IRN, issue date, invoice kind/type, currencies, supplier party, tax totals, monetary totals and line items.
3. Retrieve the current NRS reference values required by the payload.
4. Submit the mapped payload to Validate.
5. Only after validation succeeds, submit the same payload to Sign.
6. On confirmed NRS signing success, generate the taxpayer QR code and persist the QR data/image and signed state.
7. Render the invoice PDF with a visible QR and IRN.

For a validation failure, stop before signing and correct the returned validation issues. For authentication failures, verify the environment and the matching API key/secret pair. For timeouts or ambiguous errors after signing starts, reconcile by IRN before retrying. Never log API secrets, public/private crypto material or full taxpayer response bodies unnecessarily.

## 8. Version history

| Version | Date | Change |
|---|---|---|
| 1.0.0 | 11 Dec 2026 | Initial consolidated SI reference based on the current ERP invoice JSON, current TS-Flow integration source, current NRS developer documentation and matching stored Sandbox QR evidence. |

## Official references

- NRS API documentation: https://einvoice.nrs.gov.ng/docs/introduction
- Authentication: https://einvoice.nrs.gov.ng/docs/authentication
- Environments: https://einvoice.nrs.gov.ng/docs/environments
- IRN generation: https://einvoice.nrs.gov.ng/docs/system-integrator/generate-irn
- Invoice schema: https://einvoice.nrs.gov.ng/docs/system-integrator/invoice-schema
- Signing: https://einvoice.nrs.gov.ng/docs/access-point-providers/sign
- QR code generation: https://einvoice.nrs.gov.ng/docs/system-integrator/qr-code
- Invoice download (APP): https://einvoice.nrs.gov.ng/docs/access-point-providers/download
- Currencies: https://einvoice.nrs.gov.ng/docs/resources/get-currencies
- Invoice types: https://einvoice.nrs.gov.ng/docs/resources/get-invoice-type
- Payment means: https://einvoice.nrs.gov.ng/docs/resources/get-payment-means
- Tax categories: https://einvoice.nrs.gov.ng/docs/resources/get-tax-categories
- HS/product codes: https://einvoice.nrs.gov.ng/docs/resources/get-products-codes
- Service codes: https://einvoice.nrs.gov.ng/docs/resources/get-service-codes
- Invoice quantity codes: https://einvoice.nrs.gov.ng/docs/resources/invoice-quantity-codes
- API changelog: https://einvoice.nrs.gov.ng/changelog
