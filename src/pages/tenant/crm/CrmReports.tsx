import { useMemo, useState } from "react";
import { subDays, startOfMonth, startOfQuarter, startOfYear } from "date-fns";
import { BarChart3, Download, FileText, Loader2, Plus, Trash2 } from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { jsPDF } from "jspdf";
import { toast } from "sonner";
import { PageHeader } from "@/components/shared/PageHeader";
import { CrmNavigation } from "@/components/crm/CrmNavigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCrmPipelines } from "@/hooks/useCrmDeals";
import { useTeam } from "@/hooks/useCompanyData";
import { useCrmAnalyticsReport, useCrmSavedReports, useDeleteCrmReport, useSaveCrmReport } from "@/hooks/useCrmEnterprise";
import { formatNGN } from "@/lib/format";
import { generateCsv, downloadCsv } from "@/lib/csvExport";
import type { CrmSavedReport } from "@/integrations/supabase/appSchema";

const CHART_COLORS = ["#2563eb", "#0ea5e9", "#f59e0b", "#10b981", "#ef4444", "#8b5cf6"];

type DatePreset = "this_month" | "last_30_days" | "this_quarter" | "this_year" | "all";

function rangeForPreset(preset: DatePreset): { from: string | null; to: string | null } {
  const now = new Date();
  if (preset === "all") return { from: null, to: null };
  if (preset === "last_30_days") return { from: subDays(now, 30).toISOString(), to: now.toISOString() };
  if (preset === "this_quarter") return { from: startOfQuarter(now).toISOString(), to: now.toISOString() };
  if (preset === "this_year") return { from: startOfYear(now).toISOString(), to: now.toISOString() };
  return { from: startOfMonth(now).toISOString(), to: now.toISOString() };
}

export default function CrmReports() {
  const [tab, setTab] = useState<CrmSavedReport["report_type"]>("sales");
  const [preset, setPreset] = useState<DatePreset>("this_year");
  const [pipelineId, setPipelineId] = useState<string>("all");
  const [ownerId, setOwnerId] = useState<string>("all");
  const [saveOpen, setSaveOpen] = useState(false);
  const [reportName, setReportName] = useState("");
  const [reportDesc, setReportDesc] = useState("");
  const [reportVis, setReportVis] = useState<"personal" | "shared">("personal");

  const range = useMemo(() => rangeForPreset(preset), [preset]);
  const pipelinesQuery = useCrmPipelines();
  const teamQuery = useTeam();
  const reportQuery = useCrmAnalyticsReport({
    reportType: tab,
    from: range.from,
    to: range.to,
    pipelineId: pipelineId === "all" ? null : pipelineId,
    ownerId: ownerId === "all" ? null : ownerId,
  });
  const savedReportsQuery = useCrmSavedReports();
  const saveReport = useSaveCrmReport();
  const deleteReport = useDeleteCrmReport();

  const report = reportQuery.data?.data ?? null;
  const members = teamQuery.data?.members;
  const data = useMemo(() => {
    if (!report) return null;
    const names = new Map((members ?? []).map((m) => [m.user_id, m.display_name]));
    return {
      ...report,
      sales_by_owner: report.sales_by_owner.map((o) => ({ ...o, display_name: names.get(o.owner_id) || `Team member ${o.owner_id.slice(0, 8)}` })),
    };
  }, [report, members]);
  const migrationPending = Boolean(reportQuery.data?.migrationPending);

  const exportCsv = () => {
    if (!data) return;
    if (tab === "sales" || tab === "performance") {
      const headers = ["Owner", "Won Deals", "Won Amount", "Open Amount"];
      const rows = data.sales_by_owner.map((r) => [r.display_name, r.won_count, r.won_amount, r.open_amount]);
      downloadCsv(generateCsv(headers, rows), `tsflow-crm-${tab}-report.csv`);
    } else if (tab === "leads") {
      const headers = ["Source", "Leads", "Converted"];
      const rows = data.leads_by_source.map((r) => [r.source, r.count, r.converted]);
      downloadCsv(generateCsv(headers, rows), "tsflow-crm-leads-report.csv");
    } else {
      const headers = ["Activity Type", "Total", "Completed", "Overdue"];
      const rows = data.activities_by_type.map((r) => [r.activity_type, r.total, r.completed, r.overdue]);
      downloadCsv(generateCsv(headers, rows), "tsflow-crm-activities-report.csv");
    }
    toast.success("CSV exported");
  };

  const exportPdf = () => {
    if (!data) return;
    const doc = new jsPDF();
    doc.setFontSize(16);
    doc.text(`TS-Flow CRM — ${tab.toUpperCase()} Report`, 14, 20);
    doc.setFontSize(10);
    doc.text(`Total Revenue: ${formatNGN(data.summary.total_revenue)}`, 14, 34);
    doc.text(`Won Deals: ${data.summary.won_deals}  |  Open Deals: ${data.summary.open_deals}  |  Win Rate: ${data.summary.win_rate}%`, 14, 42);
    doc.text(`Avg Deal Size: ${formatNGN(data.summary.avg_deal_size)}`, 14, 50);
    doc.text(`Total Leads: ${data.summary.total_leads}  |  Converted: ${data.summary.converted_leads} (${data.summary.conversion_rate}%)`, 14, 58);
    doc.text(`Activities Completed: ${data.summary.completed_activities}  |  Overdue: ${data.summary.overdue_activities}`, 14, 66);
    doc.save(`tsflow-crm-${tab}-report.pdf`);
    toast.success("PDF exported");
  };

  const handleSaveReport = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!reportName.trim()) return;
    try {
      await saveReport.mutateAsync({
        name: reportName,
        description: reportDesc,
        report_type: tab,
        visibility: reportVis,
        config: { preset, pipelineId, ownerId },
      });
      toast.success("Custom report saved");
      setSaveOpen(false);
      setReportName("");
      setReportDesc("");
    } catch (err) {
      toast.error("Could not save report", { description: err instanceof Error ? err.message : "Apply Phase 6 migration first." });
    }
  };

  return (
    <div>
      <PageHeader
        title="Reports & Analytics"
        description="Live revenue, pipeline velocity, lead conversion, and activity performance."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="outline" disabled={!data} onClick={exportCsv}>
              <Download className="mr-1.5 h-4 w-4" /> CSV
            </Button>
            <Button size="sm" variant="outline" disabled={!data} onClick={exportPdf}>
              <FileText className="mr-1.5 h-4 w-4" /> PDF
            </Button>
            <Button size="sm" onClick={() => setSaveOpen(true)}>
              <Plus className="mr-1.5 h-4 w-4" /> Create Report
            </Button>
          </div>
        }
      />
      <CrmNavigation />
      <main className="flex flex-col gap-5 p-6">
        <Card className="flex flex-wrap items-center gap-3 p-3">
          <Select value={preset} onValueChange={(v) => setPreset(v as DatePreset)}>
            <SelectTrigger className="h-9 w-[155px]" aria-label="Report period"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="this_month">This Month</SelectItem>
              <SelectItem value="last_30_days">Last 30 Days</SelectItem>
              <SelectItem value="this_quarter">This Quarter</SelectItem>
              <SelectItem value="this_year">This Year</SelectItem>
              <SelectItem value="all">All Time</SelectItem>
            </SelectContent>
          </Select>
          <Select value={pipelineId} onValueChange={setPipelineId}>
            <SelectTrigger className="h-9 w-[180px]" aria-label="Pipeline filter"><SelectValue placeholder="All pipelines" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All pipelines</SelectItem>
              {(pipelinesQuery.data ?? []).map((p) => (
                <SelectItem key={p.id} value={p.id}>{p.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={ownerId} onValueChange={setOwnerId}>
            <SelectTrigger className="h-9 w-[180px]" aria-label="Owner filter"><SelectValue placeholder="All owners" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All owners</SelectItem>
              {(teamQuery.data?.members ?? []).map((m) => (
                <SelectItem key={m.user_id} value={m.user_id}>{m.display_name || m.email || "Team member"}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </Card>

        {migrationPending && (
          <Card className="border-amber-500/30 bg-amber-500/5 p-5 text-sm text-muted-foreground">
            Server-side CRM analytics require the Phase 6 migration (<span className="font-mono text-xs">crm_analytics_report</span> RPC &amp; <span className="font-mono text-xs">crm_saved_reports</span> table). Review and apply <span className="font-mono text-xs">20261225101000_crm_phase6_notes_attachments_preferences_and_reports.sql</span> to activate live charts and exports.
          </Card>
        )}

        <Tabs value={tab} onValueChange={(v) => setTab(v as CrmSavedReport["report_type"])} className="space-y-4">
          <TabsList className="flex-wrap">
            <TabsTrigger value="sales">Sales</TabsTrigger>
            <TabsTrigger value="leads">Leads</TabsTrigger>
            <TabsTrigger value="activities">Activities</TabsTrigger>
            <TabsTrigger value="performance">Performance</TabsTrigger>
            <TabsTrigger value="custom">Custom ({savedReportsQuery.data?.rows.length ?? 0})</TabsTrigger>
          </TabsList>

          {reportQuery.isLoading ? (
            <div className="flex items-center justify-center py-16 text-sm text-muted-foreground">
              <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Calculating analytics…
            </div>
          ) : data && (
            <>
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <Card><CardHeader className="pb-1"><CardTitle className="text-xs uppercase text-muted-foreground">Total Revenue</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold tabular-nums">{formatNGN(data.summary.total_revenue)}</p></CardContent></Card>
                <Card><CardHeader className="pb-1"><CardTitle className="text-xs uppercase text-muted-foreground">Won Deals</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold tabular-nums">{data.summary.won_deals}</p></CardContent></Card>
                <Card><CardHeader className="pb-1"><CardTitle className="text-xs uppercase text-muted-foreground">Win Rate</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold tabular-nums">{data.summary.win_rate}%</p></CardContent></Card>
                <Card><CardHeader className="pb-1"><CardTitle className="text-xs uppercase text-muted-foreground">Avg. Deal Size</CardTitle></CardHeader><CardContent><p className="text-2xl font-bold tabular-nums">{formatNGN(data.summary.avg_deal_size)}</p></CardContent></Card>
              </div>

              <TabsContent value="sales" className="grid gap-6 xl:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle className="text-base">Deals by Stage</CardTitle><CardDescription>Share of opportunities across active pipeline stages.</CardDescription></CardHeader>
                  <CardContent className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={data.deals_by_stage} dataKey="deal_count" nameKey="stage_name" innerRadius={58} outerRadius={92} paddingAngle={2}>
                          {data.deals_by_stage.map((_entry, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                        </Pie>
                        <Tooltip />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader><CardTitle className="text-base">Sales by Owner</CardTitle><CardDescription>Closed-won revenue compared with open pipeline value.</CardDescription></CardHeader>
                  <CardContent className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.sales_by_owner} layout="vertical" margin={{ left: 24, right: 20 }}>
                        <CartesianGrid strokeDasharray="3 3" horizontal={false} />
                        <XAxis type="number" tick={{ fontSize: 11 }} />
                        <YAxis type="category" dataKey="display_name" width={110} tick={{ fontSize: 11 }} />
                        <Tooltip formatter={(val: number) => formatNGN(val)} />
                        <Bar dataKey="won_amount" name="Won" fill="#2563eb" radius={[0, 4, 4, 0]} />
                        <Bar dataKey="open_amount" name="Open" fill="#93c5fd" radius={[0, 4, 4, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="leads" className="grid gap-6 xl:grid-cols-2">
                <Card>
                  <CardHeader><CardTitle className="text-base">Leads by Source</CardTitle></CardHeader>
                  <CardContent className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.leads_by_source}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="source" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Bar dataKey="count" name="Total Leads" fill="#2563eb" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="converted" name="Converted" fill="#10b981" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><CardTitle className="text-base">Leads by Status</CardTitle><CardDescription>Conversion rate: {data.summary.conversion_rate}%</CardDescription></CardHeader>
                  <CardContent className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <PieChart>
                        <Pie data={data.leads_by_status} dataKey="count" nameKey="status" innerRadius={54} outerRadius={88}>
                          {data.leads_by_status.map((_e, idx) => <Cell key={idx} fill={CHART_COLORS[idx % CHART_COLORS.length]} />)}
                        </Pie>
                        <Tooltip />
                        <Legend />
                      </PieChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="activities">
                <Card>
                  <CardHeader><CardTitle className="text-base">Activities by Type</CardTitle><CardDescription>Completed: {data.summary.completed_activities} · Overdue: {data.summary.overdue_activities}</CardDescription></CardHeader>
                  <CardContent className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={data.activities_by_type}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="activity_type" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="total" name="Total" fill="#64748b" />
                        <Bar dataKey="completed" name="Completed" fill="#10b981" />
                        <Bar dataKey="overdue" name="Overdue" fill="#ef4444" />
                      </BarChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              </TabsContent>

              <TabsContent value="performance">
                <Card>
                  <CardHeader><CardTitle className="text-base">Monthly Trend</CardTitle></CardHeader>
                  <CardContent className="h-72">
                    <ResponsiveContainer width="100%" height="100%">
                      <LineChart data={data.monthly_trend}>
                        <CartesianGrid strokeDasharray="3 3" />
                        <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                        <YAxis tick={{ fontSize: 11 }} />
                        <Tooltip />
                        <Legend />
                        <Line type="monotone" dataKey="won_amount" name="Won Revenue" stroke="#2563eb" strokeWidth={2} />
                        <Line type="monotone" dataKey="leads_created" name="Leads Created" stroke="#10b981" strokeWidth={2} />
                      </LineChart>
                    </ResponsiveContainer>
                  </CardContent>
                </Card>
              </TabsContent>
            </>
          )}

          <TabsContent value="custom">
            <Card>
              <CardHeader className="flex flex-row items-center justify-between">
                <div>
                  <CardTitle className="text-base">Saved Custom Reports</CardTitle>
                  <CardDescription>Reuse filter presets across your team or keep them personal.</CardDescription>
                </div>
                <Button size="sm" onClick={() => setSaveOpen(true)}><Plus className="mr-1.5 h-4 w-4" /> New report</Button>
              </CardHeader>
              <CardContent className="divide-y divide-border">
                {(savedReportsQuery.data?.rows ?? []).length === 0 ? (
                  <div className="flex flex-col items-center gap-2 py-10 text-center text-xs text-muted-foreground">
                    <BarChart3 className="h-7 w-7 opacity-50" />
                    <p>No custom reports saved yet.</p>
                  </div>
                ) : (savedReportsQuery.data?.rows ?? []).map((rep) => (
                  <div key={rep.id} className="flex items-center justify-between gap-3 py-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <p className="font-medium text-sm">{rep.name}</p>
                        <Badge variant="outline" className="text-[10px] capitalize">{rep.report_type}</Badge>
                        <Badge variant="secondary" className="text-[10px] capitalize">{rep.visibility}</Badge>
                      </div>
                      {rep.description && <p className="text-xs text-muted-foreground">{rep.description}</p>}
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="outline" onClick={() => setTab(rep.report_type)}>Open</Button>
                      <Button size="icon" variant="ghost" className="h-8 w-8 text-destructive" onClick={() => void deleteReport.mutateAsync(rep.id).then(() => toast.success("Report deleted"))}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>
      </main>

      <Dialog open={saveOpen} onOpenChange={setSaveOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Save Custom Report</DialogTitle>
            <DialogDescription>Stores your current report tab and filter parameters.</DialogDescription>
          </DialogHeader>
          <form onSubmit={(e) => void handleSaveReport(e)} className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="rep-name">Report name *</Label>
              <Input id="rep-name" required value={reportName} onChange={(e) => setReportName(e.target.value)} placeholder="e.g. Q4 Sales by Owner" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="rep-desc">Description</Label>
              <Input id="rep-desc" value={reportDesc} onChange={(e) => setReportDesc(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label>Visibility</Label>
              <Select value={reportVis} onValueChange={(v) => setReportVis(v as "personal" | "shared")}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="personal">Personal</SelectItem>
                  <SelectItem value="shared">Shared (Company)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setSaveOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saveReport.isPending}>Save Report</Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
