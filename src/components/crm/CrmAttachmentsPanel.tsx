import { useRef, useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Download, FileText, Loader2, Paperclip, Trash2, Upload } from "lucide-react";
import { toast } from "sonner";
import { supabase } from "@/integrations/supabase/client";
import {
  useCreateCrmAttachment,
  useCrmAttachments,
  useDeleteCrmAttachment,
  type CrmRecordLink,
} from "@/hooks/useCrmEnterprise";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

interface CrmAttachmentsPanelProps {
  link: CrmRecordLink;
  canWrite?: boolean;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function CrmAttachmentsPanel({ link, canWrite = true }: CrmAttachmentsPanelProps) {
  const fileRef = useRef<HTMLInputElement | null>(null);
  const query = useCrmAttachments(link);
  const uploadMutation = useCreateCrmAttachment(link);
  const deleteMutation = useDeleteCrmAttachment();

  const rows = query.data?.rows ?? [];
  const migrationPending = Boolean(query.data?.migrationPending);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const handleDownload = async (doc: { id: string; file_name: string; storage_path: string }) => {
    setDownloadingId(doc.id);
    try {
      const { data, error } = await supabase.storage.from("crm-attachments").createSignedUrl(doc.storage_path, 60);
      if (error || !data?.signedUrl) throw error ?? new Error("Could not generate download link.");
      const a = document.createElement("a");
      a.href = data.signedUrl;
      a.download = doc.file_name;
      a.rel = "noopener noreferrer";
      a.click();
    } catch (err) {
      toast.error("Download failed", { description: err instanceof Error ? err.message : "Try again." });
    } finally {
      setDownloadingId(null);
    }
  };

  const onFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      await uploadMutation.mutateAsync(file);
      toast.success(`Uploaded "${file.name}"`);
    } catch (err) {
      toast.error("Attachment upload failed", { description: err instanceof Error ? err.message : "Try again." });
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2 pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Paperclip className="h-4 w-4 text-primary" /> Documents
          <Badge variant="secondary" className="text-[10px]">{rows.length}</Badge>
        </CardTitle>
        {canWrite && !migrationPending && (
          <>
            <input ref={fileRef} type="file" className="hidden" onChange={(e) => void onFileSelected(e)} />
            <Button type="button" size="sm" variant="outline" disabled={uploadMutation.isPending} onClick={() => fileRef.current?.click()}>
              {uploadMutation.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}
              Upload file
            </Button>
          </>
        )}
      </CardHeader>
      <CardContent>
        {migrationPending ? (
          <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
            Document attachments await the Phase 6 migration (`crm_attachments`) and a private Supabase Storage bucket named <span className="font-mono">crm-attachments</span>.
          </div>
        ) : query.isLoading ? (
          <div className="flex items-center justify-center py-6 text-xs text-muted-foreground">
            <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading documents…
          </div>
        ) : rows.length === 0 ? (
          <p className="py-6 text-center text-xs text-muted-foreground">No documents attached yet. Upload proposals, contracts, or supporting PDFs (max 20 MB).</p>
        ) : (
          <div className="divide-y divide-border">
            {rows.map((doc) => (
              <div key={doc.id} className="flex items-center justify-between gap-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <FileText className="h-4 w-4 shrink-0 text-primary" />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{doc.file_name}</p>
                    <p className="text-[11px] text-muted-foreground">
                      {formatBytes(doc.size_bytes)} · {formatDistanceToNow(new Date(doc.created_at), { addSuffix: true })}
                    </p>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7"
                    title="Download attachment"
                    disabled={downloadingId === doc.id}
                    onClick={() => void handleDownload(doc)}
                  >
                    {downloadingId === doc.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
                  </Button>
                  {canWrite && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="h-7 w-7 text-destructive hover:text-destructive"
                      title="Delete attachment"
                      onClick={() => void deleteMutation.mutateAsync(doc).then(() => toast.success("Attachment deleted"))}
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
