import { useState } from "react";
import { formatDistanceToNow } from "date-fns";
import { Loader2, Pin, PinOff, Plus, StickyNote, Trash2 } from "lucide-react";
import { toast } from "sonner";
import {
  useCreateCrmNote,
  useCrmNotes,
  useDeleteCrmNote,
  useUpdateCrmNote,
  type CrmRecordLink,
} from "@/hooks/useCrmEnterprise";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

interface CrmNotesPanelProps {
  link: CrmRecordLink;
  canWrite?: boolean;
}

export function CrmNotesPanel({ link, canWrite = true }: CrmNotesPanelProps) {
  const notesQuery = useCrmNotes(link);
  const createNote = useCreateCrmNote(link);
  const updateNote = useUpdateCrmNote();
  const deleteNote = useDeleteCrmNote();

  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");

  const rows = notesQuery.data?.rows ?? [];
  const migrationPending = Boolean(notesQuery.data?.migrationPending);

  const handleAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!body.trim()) return;
    try {
      await createNote.mutateAsync({ title, body });
      setTitle("");
      setBody("");
      toast.success("Note added");
    } catch (err) {
      toast.error("Could not add note", { description: err instanceof Error ? err.message : "Try again." });
    }
  };

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <StickyNote className="h-4 w-4 text-primary" /> Notes
          <Badge variant="secondary" className="text-[10px]">{rows.length}</Badge>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {migrationPending ? (
          <div className="rounded-md border border-dashed p-6 text-center text-xs text-muted-foreground">
            Dedicated CRM Notes await the Phase 6 migration (`crm_notes`). Apply the migration to save and pin structured notes.
          </div>
        ) : (
          <>
            {canWrite && (
              <form onSubmit={(e) => void handleAdd(e)} className="space-y-2 rounded-md border border-border bg-muted/20 p-3">
                <Input
                  placeholder="Note title (optional)"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  maxLength={160}
                  className="h-8 bg-background text-sm"
                />
                <Textarea
                  placeholder="Write a note, call summary, or internal decision…"
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  rows={3}
                  className="bg-background text-sm"
                  required
                />
                <div className="flex justify-end">
                  <Button type="submit" size="sm" disabled={!body.trim() || createNote.isPending}>
                    {createNote.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Plus className="mr-1.5 h-3.5 w-3.5" />}
                    Add note
                  </Button>
                </div>
              </form>
            )}

            {notesQuery.isLoading ? (
              <div className="flex items-center justify-center py-6 text-xs text-muted-foreground">
                <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading notes…
              </div>
            ) : rows.length === 0 ? (
              <p className="py-6 text-center text-xs text-muted-foreground">No notes yet for this record.</p>
            ) : (
              <div className="space-y-2.5">
                {rows.map((note) => (
                  <article key={note.id} className={`rounded-md border p-3 ${note.is_pinned ? "border-primary/40 bg-primary/5" : "border-border"}`}>
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          {note.title && <h3 className="truncate text-sm font-semibold">{note.title}</h3>}
                          {note.is_pinned && <Badge variant="outline" className="text-[10px]">Pinned</Badge>}
                        </div>
                        <p className="mt-1 whitespace-pre-wrap text-sm text-foreground/90">{note.body}</p>
                        <p className="mt-2 text-[11px] text-muted-foreground">
                          {formatDistanceToNow(new Date(note.created_at), { addSuffix: true })}
                        </p>
                      </div>
                      {canWrite && (
                        <div className="flex shrink-0 items-center gap-1">
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7"
                            title={note.is_pinned ? "Unpin note" : "Pin note"}
                            onClick={() => void updateNote.mutateAsync({ id: note.id, is_pinned: !note.is_pinned })}
                          >
                            {note.is_pinned ? <PinOff className="h-3.5 w-3.5" /> : <Pin className="h-3.5 w-3.5" />}
                          </Button>
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon"
                            className="h-7 w-7 text-destructive hover:text-destructive"
                            title="Delete note"
                            onClick={() => void deleteNote.mutateAsync(note.id).then(() => toast.success("Note deleted"))}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        </div>
                      )}
                    </div>
                  </article>
                ))}
              </div>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
