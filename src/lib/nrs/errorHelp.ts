/** Turns an NRS refusal into what went wrong and how to put it right. */
export interface NrsErrorHelp {
  problem: string;
  fix: string;
  where: "customer" | "invoice" | "company" | "products" | "connection" | null;
}

type Rule = [test: RegExp, help: NrsErrorHelp];

// Field names as NRS writes them, for example
// "invoicerequest.invoice.accountingcustomerparty.postaladdress.streetname is a required field".
const PARTIES = [
  [/customer/, "customer", "Your customer", "the customer record"],
  [/supplier/, "company", "Your company", "Settings, then Company"],
] as const;
const PARTY_FIELDS: Array<[RegExp, string, string]> = [
  [/telephone|phone/, "phone number", "Write it with the country code, for example +2348012345678."],
  [/streetname|street_name/, "street address", "Add the street address."],
  [/cityname|city_name/, "city", "Add the city."],
  [/postalzone|postal_zone/, "postal code", "Add the postal code."],
  [/\blga\b/, "local government", "Choose the local government."],
  [/\bstate\b/, "state", "Choose the state."],
  [/country/, "country", "Choose the country."],
  [/postaladdress|postal_address/, "address", "Complete the address."],
  [/email/, "email address", "Correct the email address."],
  [/\btin\b/, "tax ID (TIN)", "Check the tax ID number."],
  [/party_?name|partyname/, "name", "Add the name."],
];

const RULES: Rule[] = [
  [/billing_?reference/, { problem: "A credit or debit note must name the invoice it corrects.", fix: "Edit the invoice and choose the original signed invoice.", where: "invoice" }],
  [/hsn_?code|product_category/, { problem: "A product on this invoice has a missing or wrong NRS product code.", fix: "Open the product and choose its NRS code from the list.", where: "products" }],
  [/isic_?code|service_category/, { problem: "A service on this invoice has a missing or wrong NRS service code.", fix: "Open the service and choose its NRS code from the list.", where: "products" }],
  [/price_?unit/, { problem: "The unit on a line isn't one NRS accepts.", fix: "Edit the line and choose a unit from the list.", where: "invoice" }],
  [/invoiced_?quantity|base_?quantity/, { problem: "A line has no quantity, or its quantity is zero.", fix: "Enter a quantity above zero.", where: "invoice" }],
  [/tax_?(category|rate|amount|total)|zero_vat/, { problem: "The VAT on a line doesn't match its VAT type.", fix: "Check the VAT type and rate on each line.", where: "invoice" }],
  [/business.?code|service.?id|business.?id|issuing business/, { problem: "NRS doesn't recognise your business details.", fix: "Check the Business ID and Service ID in Settings, then NRS Integration.", where: "connection" }],
  [/already registered|duplicate irn|duplicate request/, { problem: "NRS may already have this invoice.", fix: "Use Check with NRS before sending it again.", where: null }],
  [/try again later|unable to complete this operation|temporar/, { problem: "NRS couldn't process this at that time and gave no other reason.", fix: "Try again later. If it keeps happening, contact NRS support.", where: null }],
];

const BY_STATUS: Record<number, NrsErrorHelp> = {
  401: { problem: "NRS didn't accept your keys.", fix: "Check that the API key and secret belong together and match the environment in Settings, then NRS Integration.", where: "connection" },
  403: { problem: "NRS doesn't allow your account to do this.", fix: "Check that your NRS account is active and has permission for this, then contact NRS support.", where: "connection" },
  429: { problem: "NRS received too many requests.", fix: "Wait a few minutes, then try again.", where: null },
};

export function explainNrsError(message: string | null | undefined, httpStatus?: number | null): NrsErrorHelp | null {
  const text = (message ?? "").toLowerCase();
  const party = PARTIES.find(([test]) => /party/.test(text) && test.test(text));
  if (party) {
    const field = PARTY_FIELDS.find(([test]) => test.test(text));
    if (field) {
      return { problem: `${party[2]}'s ${field[1]} is missing or not in the form NRS accepts.`, fix: `${field[2]} You'll find it in ${party[3]}.`, where: party[1] };
    }
  }
  const rule = RULES.find(([test]) => test.test(text));
  if (rule) return rule[1];
  if (!httpStatus) return null;
  if (httpStatus >= 500) return { problem: "NRS has a problem on its side.", fix: "Try again later.", where: null };
  return BY_STATUS[httpStatus] ?? null;
}
