import type { CrmLeadStatus } from "@/integrations/supabase/appSchema";

/** Up to two letters that stand for a person or company. */
export function initialsOf(name: string): string {
  return name.split(/\s+/).filter((part) => /^[\p{L}\p{N}]/u.test(part)).map((part) => part[0]).slice(0, 2).join("").toUpperCase();
}

const AVATARS = [
  "bg-blue-100 text-blue-800", "bg-emerald-100 text-emerald-800", "bg-violet-100 text-violet-800",
  "bg-orange-100 text-orange-800", "bg-rose-100 text-rose-800", "bg-cyan-100 text-cyan-800",
];

/** The same name always gets the same colour. */
export function avatarClass(name: string): string {
  let sum = 0;
  for (const letter of name) sum = (sum * 31 + letter.codePointAt(0)!) % 9973;
  return AVATARS[sum % AVATARS.length];
}

/** `rgb(…)` with some see-through, for soft backgrounds. */
export const softColor = (color: string, share = 0.1) => color.replace("rgb(", "rgba(").replace(")", `, ${share})`);

export interface LeadStage { value: CrmLeadStatus; label: string; hint: string; color: string }

/** A lead's stages in order. White text is readable on every colour. */
export const LEAD_STAGES: LeadStage[] = [
  { value: "New", label: "New", hint: "Not contacted yet", color: "rgb(14, 116, 144)" },
  { value: "Contacted", label: "Contacted", hint: "In conversation", color: "rgb(29, 95, 209)" },
  { value: "Qualified", label: "Qualified", hint: "Likely to buy", color: "rgb(67, 56, 202)" },
  { value: "Converted", label: "Customer", hint: "Won from leads", color: "rgb(21, 128, 61)" },
  { value: "Unqualified", label: "Not a good fit", hint: "Not buying for now", color: "rgb(82, 97, 120)" },
];

export const leadStage = (status: string): LeadStage => LEAD_STAGES.find((stage) => stage.value === status) ?? { ...LEAD_STAGES[0], label: status };
