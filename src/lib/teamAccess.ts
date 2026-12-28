import type { TenantRole } from "@/lib/tenantAdmin";

/** What each company role can do with invoices and money. CRM access is set separately, below. */
export const roleCan: Record<TenantRole, string> = {
  company_admin: "Everything, including settings, the NRS connection and this page.",
  finance_officer: "Sends invoices to NRS, records payments, and manages the accounts, customers and products.",
  staff_user: "Sees invoices and writes drafts. Can’t send to NRS or record payments.",
};

export const crmProfiles = ["crm_admin", "sales_manager", "sales_rep", "sales_support", "crm_viewer"] as const;
export type CrmProfile = (typeof crmProfiles)[number];
/** "role" means the person has only what their company role already gives them in CRM. */
export type CrmLevel = CrmProfile | "role";
export interface CrmChoice { level: CrmLevel; label: string; can: string }

const MANAGES: CrmChoice[] = [
  { level: "sales_manager", label: "Sales manager", can: "Also manages the leads, contacts and deals of their sales team." },
  { level: "crm_admin", label: "CRM admin", can: "Manages everyone’s records and the CRM set-up." },
];
const CHOICES: Record<Exclude<TenantRole, "company_admin">, CrmChoice[]> = {
  staff_user: [
    { level: "role", label: "Own work only", can: "Sees and works on their own leads, contacts and deals." },
    { level: "crm_viewer", label: "Sees everything", can: "Sees everyone’s records, but only changes their own." },
    ...MANAGES,
  ],
  finance_officer: [
    { level: "role", label: "View only", can: "Sees everyone’s leads, contacts and deals, but can’t change them." },
    { level: "sales_support", label: "Sales support", can: "Sees everything, and works on their own contacts and activities." },
    { level: "sales_rep", label: "Salesperson", can: "Sees everything, and works on their own leads, contacts and deals." },
    ...MANAGES,
  ],
};

/** The CRM choices that make a difference for this role. A company admin already has all of CRM. */
export const crmChoices = (role: string): CrmChoice[] => role === "staff_user" || role === "finance_officer" ? CHOICES[role] : [];

/** CRM access only ever adds up, so the widest one a person holds is the one that counts. */
export function crmChoice(role: string, held: string[]): CrmChoice | null {
  const choices = crmChoices(role);
  return choices.slice().reverse().find((choice) => held.includes(choice.level)) ?? choices[0] ?? null;
}
