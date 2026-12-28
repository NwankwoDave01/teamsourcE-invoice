import type { ReactNode } from "react";
import { CircleAlert, Loader2 } from "lucide-react";
import { Link } from "react-router-dom";
import { AnswerNotice } from "@/components/nrs/NrsRecordCard";
import { CheckList, NrsLogo } from "@/components/nrs/Readiness";
import { Card } from "@/components/ui/card";
import type { NrsAnswer } from "@/hooks/useNrsAsk";
import type { StrictIssue } from "../../../supabase/functions/_shared/strictValidators";
import { issueArea, whereToFix } from "@/lib/nrs/readiness";

const LINK = "mt-1.5 inline-block rounded font-semibold text-primary underline-offset-4 hover:underline";

/** What NRS still needs on an invoice that has not been sent, with a link to where each thing is corrected. */
export function NrsBeforeSending({ invoice, issues, checking, checkFailed, canEdit, answer, rejection, onPreview }: {
  invoice: { id: string; customer_id: string | null; status: string };
  issues: StrictIssue[] | undefined; checking: boolean; checkFailed: boolean; canEdit: boolean;
  answer: NrsAnswer | null; rejection: ReactNode; onPreview: () => void;
}) {
  const problems = (issues ?? []).filter((issue) => issue.severity === "error");
  const warnings = (issues ?? []).filter((issue) => issue.severity === "warning");
  const wrong = new Set(problems.map((issue) => issueArea(issue.field)));
  // One box for each place that has to be corrected.
  const boxes = new Map<string, { link: ReturnType<typeof whereToFix>; messages: string[] }>();
  for (const issue of [...problems, ...warnings]) {
    const link = whereToFix(issue.field, invoice, canEdit);
    const box = boxes.get(link?.to ?? "") ?? { link, messages: [] };
    box.messages.push(issue.message);
    boxes.set(link?.to ?? "", box);
  }
  const rejected = invoice.status === "Rejected";

  return (
    <Card className="min-w-0 p-5 shadow-elegant-sm sm:p-6" role="region" aria-label="NRS">
      <NrsLogo />
      <AnswerNotice answer={answer} className="mb-4" />
      {rejection}
      {!rejected && (
        <section aria-label="Before you send" className={rejection ? "mt-5" : undefined}>
          <h2 className="font-semibold">
            {checking ? "Checking the details" : !issues ? "Details not checked yet" : problems.length ? `${problems.length} ${problems.length === 1 ? "thing" : "things"} left before NRS` : "Ready for NRS"}
          </h2>
          {checking && <p className="mt-2 flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden className="h-4 w-4 animate-spin" />This takes a moment.</p>}
          {checkFailed && <p role="alert" className="mt-2 text-sm text-muted-foreground">The details could not be checked. Refresh the page. They are always checked again before anything is sent.</p>}
          {issues && !problems.length && (
            <div className="mt-3"><CheckList rows={[["Customer details", "customer"], ["Items and VAT", "items"], ["Dates and totals", "details"], ["Your company details", "company"]]
              .map(([label, area]) => ({ label, ok: !wrong.has(area as ReturnType<typeof issueArea>) }))} /></div>
          )}
          {boxes.size > 0 && (
            <ul className="mt-3 space-y-2.5">
              {[...boxes.values()].map(({ link, messages }) => (
                <li key={link?.to ?? "none"} className="flex items-start gap-2.5 rounded-xl bg-warning/10 p-3 text-sm">
                  <CircleAlert aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <div className="min-w-0">
                    {messages.map((message, index) => <p key={index} className="break-words font-medium">{message}</p>)}
                    {link && <Link to={link.to} className={LINK}>{link.label}</Link>}
                  </div>
                </li>
              ))}
            </ul>
          )}
          {issues && !problems.length && <button type="button" onClick={onPreview} className={`${LINK} mt-4 text-sm`}>See what NRS will receive</button>}
        </section>
      )}
    </Card>
  );
}
