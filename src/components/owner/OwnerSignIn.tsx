import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { CARD, Problem } from "@/components/accounting/AccountingLook";
import { TurnstileCaptcha } from "@/components/auth/TurnstileCaptcha";
import { PhoneCode } from "@/components/owner/PhoneCode";
import { BrandLogo } from "@/components/shared/BrandLogo";
import { FormField } from "@/components/shared/FormParts";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/contexts/AuthContext";
import { confirmPhoneCode } from "@/hooks/useOwner";
import { mfaEnroll, mfaListFactors, mfaVerify, signInWithPassword, type MfaFactor } from "@/lib/authSession";

export const SuperAdminTag = () => <span className="inline-block rounded-md bg-accent px-2 py-0.5 text-xs font-semibold text-accent-foreground">Super admin</span>;

export function SignInCard({ title, note, children }: { title: string; note: ReactNode; children?: ReactNode }) {
  return (
    <main className="app-shell flex min-h-svh items-center justify-center bg-background px-4 py-8">
      <div className={`${CARD} w-full max-w-[26rem] p-6 sm:p-8`}>
        <BrandLogo className="h-8 w-auto" />
        <div className="mt-3"><SuperAdminTag /></div>
        <h1 className="mt-6 text-2xl font-semibold">{title}</h1>
        <div className="mt-1 text-sm text-muted-foreground">{note}</div>
        {children}
      </div>
    </main>
  );
}
const Working = () => <Loader2 aria-hidden className="mr-2 h-4 w-4 animate-spin" />;

export function OwnerSignIn() {
  const { refreshSession, signOutReason, logoutError, signOut } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [captcha, setCaptcha] = useState<string | null>(null);
  const [captchaKey, setCaptchaKey] = useState(0);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!captcha) return setProblem("Finish the “I am human” check first.");
    setBusy(true); setProblem(null);
    try {
      await signInWithPassword(email.trim(), password, captcha);
      await refreshSession(true);
    } catch (error) {
      const words = error instanceof Error ? error.message : "";
      setProblem(/captcha/i.test(words) ? "The “I am human” check didn’t go through. Try again." : /invalid|credential|password/i.test(words) ? "That email and password don’t match." : "We couldn’t sign you in. Check your connection and try again.");
      setBusy(false); setCaptcha(null); setCaptchaKey((key) => key + 1);
    }
  };
  return (
    <SignInCard title="Sign in" note="For the people who run TS-360.">
      <form onSubmit={submit} className="mt-5 space-y-4">
        {signOutReason === "session_expired" && !problem && <p role="status" className="rounded-lg bg-muted px-3 py-2 text-sm">You were signed out because nothing happened for an hour.</p>}
        {logoutError && <p role="alert" className="text-sm text-destructive">We couldn’t confirm that you are signed out everywhere. <button type="button" className="font-medium underline" onClick={() => void signOut().catch(() => undefined)}>Try again</button></p>}
        <FormField label="Email">{(id) => <Input id={id} type="email" required autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} />}</FormField>
        <FormField label="Password">{(id) => <Input id={id} type="password" required autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} />}</FormField>
        <TurnstileCaptcha resetKey={captchaKey} onTokenChange={setCaptcha} onError={(words) => setProblem(words || null)} />
        <Problem text={problem} />
        <Button type="submit" size="lg" className="w-full" disabled={busy}>{busy && <Working />}Continue</Button>
      </form>
    </SignInCard>
  );
}

const OtherEmail = () => {
  const { signOut } = useAuth();
  return <Button type="button" variant="link" className="w-full" onClick={() => void signOut().catch(() => undefined)}>Use another email</Button>;
};

/** The code from the person’s phone. Someone without one sets it up here first. */
export function OwnerPhoneStep() {
  const { refreshSession } = useAuth();
  const [factors, setFactors] = useState<MfaFactor[] | null>(null);
  const [factor, setFactor] = useState<string | null>(null);
  const [setup, setSetup] = useState<{ factorId: string; challengeId: string; qrCode: string; secret: string } | null>(null);
  const [code, setCode] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = () => {
    setProblem(null);
    mfaListFactors().then((all) => { const ready = all.filter((item) => item.status === "verified"); setFactors(ready); setFactor(ready[0]?.id ?? null); })
      .catch(() => setProblem("We couldn’t check your phone set-up. Check your connection and try again."));
  };
  useEffect(load, []);

  const start = async () => {
    setBusy(true); setProblem(null);
    try { const made = await mfaEnroll("TS360 authenticator"); setSetup({ factorId: made.factor.id, challengeId: made.challengeId, qrCode: made.qrCode, secret: made.secret }); }
    catch { setProblem("We couldn’t start the set-up. Try again."); }
    finally { setBusy(false); }
  };
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (code.length !== 6) return;
    setBusy(true); setProblem(null);
    try {
      if (setup) await mfaVerify(setup.factorId, setup.challengeId, code);
      else await confirmPhoneCode(code, factor ?? undefined);
    } catch { setProblem("That code was not accepted. Wait for the next one and try again."); setCode(""); setBusy(false); return; }
    // The gate shows a way to try again if this fails.
    await refreshSession(true).catch(() => undefined);
  };
  const form = (button: string) => (
    <form onSubmit={submit} className="mt-6 space-y-5">
      <div className="space-y-2"><Label htmlFor="phone-code" className="sr-only">The 6 numbers from your phone</Label><PhoneCode id="phone-code" value={code} onChange={setCode} disabled={busy} autoFocus /></div>
      <Problem text={problem} />
      <Button type="submit" size="lg" className="w-full" disabled={busy || code.length !== 6}>{busy && <Working />}{button}</Button>
    </form>
  );

  if (!factors) return <SignInCard title="Enter your phone code" note={problem ? "" : "One moment…"}>{problem && <div className="mt-4 space-y-3"><Problem text={problem} /><Button variant="outline" onClick={load}>Try again</Button></div>}<OtherEmail /></SignInCard>;
  if (setup) return (
    <SignInCard title="Set up your phone" note="Open an authenticator app on your phone, such as Google Authenticator, and scan this picture. Then type the 6 numbers it shows.">
      <img src={setup.qrCode} alt="Picture to scan with your authenticator app" className="mx-auto mt-5 h-44 w-44 rounded-lg bg-white p-2" />
      <p className="mt-3 text-sm text-muted-foreground">Can’t scan it? Type this key in the app: <span className="break-all font-mono text-foreground">{setup.secret}</span></p>
      {form("Finish and sign in")}<OtherEmail />
    </SignInCard>
  );
  if (factors.length === 0) return (
    <SignInCard title="Set up your phone" note="Everyone here signs in with a code from their phone as well as their password. It takes a minute.">
      <div className="mt-6 space-y-4"><Problem text={problem} /><Button size="lg" className="w-full" disabled={busy} onClick={() => void start()}>{busy && <Working />}Set up my phone</Button></div><OtherEmail />
    </SignInCard>
  );
  const other = factors.find((item) => item.id !== factor);
  return (
    <SignInCard title="Enter your phone code" note="Open your authenticator app and type the 6 numbers.">
      {form("Sign in")}
      {other && <Button type="button" variant="link" className="w-full" disabled={busy} onClick={() => { setFactor(other.id); setCode(""); setProblem(null); }}>Use my other phone</Button>}
      <OtherEmail />
    </SignInCard>
  );
}
