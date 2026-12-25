import { useEffect, useState, type FormEvent } from "react";
import { useParams } from "react-router-dom";
import { CheckCircle2, Loader2 } from "lucide-react";
import { TurnstileCaptcha } from "@/components/auth/TurnstileCaptcha";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

type FormDefinition = { name: string; fields: string[]; require_captcha: boolean };
const LABELS: Record<string, string> = { full_name: "Full name", business_name: "Business name", email: "Email", phone: "Phone", notes: "Message" };

export default function PublicWebform() {
  const { id = "" } = useParams();
  const endpoint = `/api/crm/webform?id=${encodeURIComponent(id)}`;
  const [form, setForm] = useState<FormDefinition | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "sending" | "sent" | "unavailable">("loading");
  const [error, setError] = useState<string | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [captchaToken, setCaptchaToken] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);

  useEffect(() => {
    let active = true;
    fetch(endpoint)
      .then(async (response) => {
        if (!response.ok) throw new Error();
        const definition = await response.json() as FormDefinition;
        if (active) { setForm(definition); setState("ready"); }
      })
      .catch(() => { if (active) setState("unavailable"); });
    return () => { active = false; };
  }, [endpoint]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setState("sending");
    setError(null);
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ values, captchaToken }),
      });
      if (!response.ok) {
        const body = await response.json().catch(() => null) as { error?: string } | null;
        throw new Error(body?.error || "Your details could not be sent. Please try again.");
      }
      setState("sent");
    } catch (err) {
      setError(err instanceof Error ? err.message : "Your details could not be sent. Please try again.");
      setCaptchaToken(null);
      setCaptchaKey((key) => key + 1);
      setState("ready");
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-muted/30 p-4">
      <Card className="w-full max-w-md">
        {state === "loading" ? (
          <CardContent className="flex justify-center p-10"><Loader2 className="h-5 w-5 animate-spin" aria-label="Loading form" /></CardContent>
        ) : state === "unavailable" || !form ? (
          <CardContent className="p-8 text-center text-sm text-muted-foreground">This form is not available.</CardContent>
        ) : state === "sent" ? (
          <CardContent className="space-y-2 p-8 text-center">
            <CheckCircle2 className="mx-auto h-8 w-8 text-primary" />
            <p className="font-medium">Thank you. We have received your details.</p>
          </CardContent>
        ) : (
          <>
            <CardHeader><CardTitle>{form.name}</CardTitle></CardHeader>
            <CardContent>
              <form className="space-y-4" onSubmit={(event) => void submit(event)}>
                {form.fields.map((field) => (
                  <div key={field} className="space-y-1.5">
                    <Label htmlFor={field}>{LABELS[field] ?? field}{field === "full_name" ? " *" : ""}</Label>
                    {field === "notes" ? (
                      <Textarea id={field} maxLength={5000} value={values[field] ?? ""} onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))} />
                    ) : (
                      <Input
                        id={field}
                        type={field === "email" ? "email" : field === "phone" ? "tel" : "text"}
                        required={field === "full_name"}
                        maxLength={field === "phone" ? 40 : 160}
                        value={values[field] ?? ""}
                        onChange={(e) => setValues((v) => ({ ...v, [field]: e.target.value }))}
                      />
                    )}
                  </div>
                ))}
                {form.require_captcha && (
                  <TurnstileCaptcha resetKey={captchaKey} onTokenChange={setCaptchaToken} onError={setError} />
                )}
                {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
                <Button type="submit" className="w-full" disabled={state === "sending" || (form.require_captcha && !captchaToken)}>
                  {state === "sending" ? "Sending…" : "Send"}
                </Button>
              </form>
            </CardContent>
          </>
        )}
      </Card>
    </main>
  );
}
