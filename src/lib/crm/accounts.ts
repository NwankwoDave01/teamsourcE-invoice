import type { CrmAccountProfile, CrmAccountSearchRow } from "@/integrations/supabase/appSchema";
import type { CrmFilterConfig, CrmListDefinition } from "./filterEngine";

export const ACCOUNT_CLASSIFICATIONS: Array<CrmAccountProfile["classification"]> = ["Enterprise", "Mid-Market", "SMB", "Partner", "Government", "Standard"];
export const ACCOUNT_STATUSES: Array<CrmAccountSearchRow["status"]> = ["Active", "Invited", "Disabled"];

const options = (values: readonly string[]) => values.map((value) => ({ value, label: value }));

export const ACCOUNT_LIST: CrmListDefinition & { searchColumns: string[] } = {
  label: "Accounts",
  searchColumns: ["name", "email", "phone", "tin", "city", "state", "industry", "website"],
  defaultSort: { field: "name", direction: "asc" },
  fields: [
    { key: "name", column: "name", label: "Account name", type: "text", nullable: false },
    { key: "email", column: "email", label: "Email", type: "text", nullable: true },
    { key: "phone", column: "phone", label: "Phone", type: "text", nullable: true },
    { key: "tin", column: "tin", label: "TIN", type: "text", nullable: true },
    { key: "city", column: "city", label: "City", type: "text", nullable: true },
    { key: "state", column: "state", label: "State", type: "text", nullable: true },
    { key: "status", column: "status", label: "Status", type: "select", nullable: false, optionsSource: "static", options: options(ACCOUNT_STATUSES) },
    { key: "created_at", column: "created_at", label: "Created date", type: "date", nullable: false, isTimestamp: true },
    { key: "classification", column: "classification", label: "Classification", type: "select", nullable: false, optionsSource: "static", options: options(ACCOUNT_CLASSIFICATIONS), group: "Sales details" },
    { key: "industry", column: "industry", label: "Industry", type: "text", nullable: true, group: "Sales details" },
    { key: "website", column: "website", label: "Website", type: "text", nullable: true, group: "Sales details" },
    { key: "account_owner_id", column: "account_owner_id", label: "Owner", type: "select", nullable: true, sortable: false, optionsSource: "users", group: "Sales details" },
    { key: "has_owner", column: "has_owner", label: "Has an owner", type: "boolean", nullable: false, sortable: false, group: "Sales details" },
    { key: "contact_count", column: "contact_count", label: "Contacts", type: "number", nullable: false, group: "Related records" },
    { key: "open_deal_count", column: "open_deal_count", label: "Open deals", type: "number", nullable: false, group: "Related records" },
    { key: "won_deal_count", column: "won_deal_count", label: "Won deals", type: "number", nullable: false, group: "Related records" },
    { key: "last_activity_at", column: "last_activity_at", label: "Last activity date", type: "date", nullable: true, isTimestamp: true, group: "Related records" },
  ],
  columns: [
    { key: "name", label: "Account", locked: true, defaultVisible: true },
    { key: "contact", label: "Email and phone", defaultVisible: true },
    { key: "location", label: "Location", defaultVisible: false },
    { key: "classification", label: "Classification", defaultVisible: true },
    { key: "industry", label: "Industry", defaultVisible: false },
    { key: "website", label: "Website", defaultVisible: false },
    { key: "account_owner_id", label: "Looked after by", defaultVisible: true },
    { key: "contact_count", label: "Contacts", defaultVisible: true },
    { key: "open_deal_count", label: "Open deals", defaultVisible: true },
    { key: "won_deal_count", label: "Won deals", defaultVisible: false },
    { key: "last_activity_at", label: "Last activity", defaultVisible: false },
    { key: "status", label: "Status", defaultVisible: false },
    { key: "created_at", label: "Created", defaultVisible: false },
  ],
};

const only = (condition: CrmFilterConfig["conditions"][number]): CrmFilterConfig => ({ version: 1, match: "all", conditions: [condition] });

export const ACCOUNT_VIEWS: Array<{ id: string; name: string; build: (userId: string) => CrmFilterConfig }> = [
  { id: "all", name: "All", build: () => ({ version: 1, match: "all", conditions: [] }) },
  { id: "mine", name: "Mine", build: (userId) => only({ id: "view-mine", field: "account_owner_id", operator: "is", value: userId }) },
  { id: "unowned", name: "Nobody looking after", build: () => only({ id: "view-unowned", field: "has_owner", operator: "is_false" }) },
  { id: "open-deals", name: "With open deals", build: () => only({ id: "view-open-deals", field: "open_deal_count", operator: "gt", value: 0 }) },
  { id: "recent", name: "Added this month", build: () => only({ id: "view-recent", field: "created_at", operator: "this_month" }) },
];
