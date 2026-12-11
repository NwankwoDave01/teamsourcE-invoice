import { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { ArrowLeft, Loader2, ShieldCheck, Smartphone } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { mfaChallenge, mfaEnroll, mfaListFactors, mfaUnenroll, mfaVerify, type MfaFactor } from "@/lib/authSession";
import { useAuth } from "@/contexts/AuthContext";

export default function Mfa() {
  const { user, mfa, mfaRequired, loading, refreshSession } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const requestedReturnTo = (location.state as { from?: string } | null)?.from;
  const returnTo = typeof requestedReturnTo === "string" && requestedReturnTo.startsWith("/") && !requestedReturnTo.startsWith("//")
    ? requestedReturnTo : "/app/dashboard";
  const [factors, setFactors] = useState<MfaFactor[]>([]);
  const [factorsLoading, setFactorsLoading] = useState(true);
  const [factorLoadError, setFactorLoadError] = useState("");
  const [factorId, setFactorId] = useState("");
  const [challengeId, setChallengeId] = useState("");
  const [qrCode, setQrCode] = useState("");
  const [secret, setSecret] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [enrolling, setEnrolling] = useState(false);
  const [removeAfterVerification, setRemoveAfterVerification] = useState("");
  const enrollmentInFlight = useRef(false);

  async function loadFactors() {
    setFactorsLoading(true);
    setFactorLoadError("");
    try {
      const available = await mfaListFactors();
      setFactors(available);
      return available;
    } catch (err) {
      setFactorLoadError(err instanceof Error ? err.message : "Authenticator factors could not be loaded.");
      throw err;
    } finally {
      setFactorsLoading(false);
    }
  }

  useEffect(() => {
    if (!loading && !user) navigate("/auth/login", { replace: true });
  }, [loading, user, navigate]);

  useEffect(() => {
    void loadFactors().then((available) => {
      const verified = available.find((item) => item.status === "verified");
      if (mfaRequired && verified) void startChallenge(verified.id);
    }).catch((err) => setError(err instanceof Error ? err.message : "Authenticator factors could not be loaded."));
  // Initial load only; startChallenge is intentionally not a dependency.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  async function startChallenge(id: string) {
    setBusy(true); setError("");
    try { setFactorId(id); setChallengeId(await mfaChallenge(id)); }
    catch (err) { setError(err instanceof Error ? err.message : "Authenticator challenge failed."); }
    finally { setBusy(false); }
  }

  async function startEnrollment() {
    if (factorsLoading || factorLoadError || busy || enrollmentInFlight.current) return;
    enrollmentInFlight.current = true;
    setBusy(true); setError("");
    try {
      const enrollment = await mfaEnroll(factors.some((factor) => factor.status === "verified") ? "Backup authenticator" : "TS-Flow authenticator");
      setFactorId(enrollment.factor.id); setChallengeId(enrollment.challengeId); setQrCode(enrollment.qrCode); setSecret(enrollment.secret); setEnrolling(true);
    } catch (err) { setError(err instanceof Error ? err.message : "Authenticator enrollment failed."); }
    finally { enrollmentInFlight.current = false; setBusy(false); }
  }

  function retryFactorLoad() {
    setError("");
    void loadFactors().then((available) => {
      const verified = available.find((item) => item.status === "verified");
      if (mfaRequired && verified) void startChallenge(verified.id);
    }).catch(() => undefined);
  }

  async function verify(e: React.FormEvent) {
    e.preventDefault();
    if (!factorId || !challengeId || !/^\d{6}$/.test(code)) return;
    setBusy(true); setError("");
    try {
      await mfaVerify(factorId, challengeId, code);
      if (removeAfterVerification) {
        await mfaUnenroll(removeAfterVerification);
        setRemoveAfterVerification("");
      }
      const updated = await refreshSession(true);
      if (!updated) throw new Error("Your verified session could not be confirmed.");
      setEnrolling(false); setQrCode(""); setSecret(""); setCode(""); setChallengeId("");
      const available = await loadFactors();
      if (mfaRequired) navigate(returnTo, { replace: true });
      else if (available.some((item) => item.status === "verified")) setError("Authenticator verified. Add a second device as a backup before relying on MFA.");
    } catch (err) { setError(err instanceof Error ? err.message : "Authenticator code was not accepted."); }
    finally { setBusy(false); }
  }

  async function removeFactor(id: string) {
    if (!window.confirm("Remove this authenticator from the account?")) return;
    setError(""); setBusy(true);
    try {
      if (!mfa?.aal2) {
        setRemoveAfterVerification(id);
        setFactorId(id);
        setChallengeId(await mfaChallenge(id));
        return;
      }
      await mfaUnenroll(id);
      await refreshSession(true);
      await loadFactors();
    } catch (err) { setError(err instanceof Error ? err.message : "Authenticator could not be removed."); }
    finally { setBusy(false); }
  }

  if (loading || !user) return <div className="flex min-h-screen items-center justify-center"><Loader2 className="h-6 w-6 animate-spin" /></div>;
  const verifiedFactors = factors.filter((factor) => factor.status === "verified");

  return <main className="flex min-h-screen items-center justify-center bg-muted/30 px-4 py-8">
    <Card className="w-full max-w-lg space-y-5 p-7">
      <div className="space-y-2 text-center">
        <ShieldCheck className="mx-auto h-9 w-9 text-primary" />
        <h1 className="text-2xl font-semibold">Authenticator security</h1>
        <p className="text-sm text-muted-foreground">{mfaRequired ? "Verify your authenticator to continue to TS-Flow." : "Manage authenticator apps for this account."}</p>
      </div>
      {error && !factorLoadError && <p role="alert" className="rounded-md border border-destructive/30 p-3 text-sm text-destructive">{error}</p>}
      {factorsLoading && <div role="status" className="flex items-center justify-center gap-2 py-4 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" />Loading your authenticators…</div>}
      {!factorsLoading && factorLoadError && <div className="space-y-3 rounded-md border border-destructive/30 p-4 text-sm">
        <p role="alert">{factorLoadError}</p>
        <Button className="w-full" variant="outline" onClick={retryFactorLoad}>Retry</Button>
      </div>}
      {!factorsLoading && !factorLoadError && mfaRequired && !verifiedFactors.length && !enrolling && <div className="space-y-3 rounded-md border border-amber-500/30 bg-amber-500/10 p-4 text-sm">
        <p>This account must enroll an authenticator before accessing company data.</p>
        <p className="text-muted-foreground">If you have lost every registered device, contact your organization’s administrator through its verified support process.</p>
        <Button className="w-full" disabled={busy || factorsLoading} onClick={() => void startEnrollment()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Set up authenticator</Button>
      </div>}
      {enrolling ? <section className="space-y-4">
        <p className="text-sm">Scan this QR code with an authenticator app, then enter its current six-digit code.</p>
        {qrCode && <img className="mx-auto h-48 w-48 rounded bg-white p-2" alt="Authenticator enrollment QR code" src={qrCode} />}
        <div className="space-y-1"><Label htmlFor="totp-secret">Manual setup key</Label><Input id="totp-secret" readOnly value={secret} onFocus={(event) => event.currentTarget.select()} /></div>
        <form onSubmit={verify} className="space-y-3"><Label htmlFor="totp-code">Six-digit code</Label><Input id="totp-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required /><Button className="w-full" disabled={busy || code.length !== 6}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Verify and enable</Button></form>
        <p className="text-xs text-muted-foreground">Save the setup key in a secure password manager. Add a second authenticator device as your backup.</p>
      </section> : challengeId ? <form onSubmit={verify} className="space-y-3">
        <Label htmlFor="totp-code">Authenticator code</Label><Input id="totp-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength={6} autoFocus value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, "").slice(0, 6))} required />
        <Button className="w-full" disabled={busy || code.length !== 6}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Verify and continue</Button>
        {verifiedFactors.length > 1 && <div className="space-y-2">{verifiedFactors.filter((factor) => factor.id !== factorId).map((factor) => <Button key={factor.id} type="button" variant="outline" className="w-full" onClick={() => void startChallenge(factor.id)}>{factor.friendly_name || "Backup authenticator"}</Button>)}</div>}
      </form> : !factorsLoading && !factorLoadError && !mfaRequired && <>
        {verifiedFactors.map((factor) => <div key={factor.id} className="flex items-center gap-3 rounded-md border p-3 text-sm"><Smartphone className="h-4 w-4 text-primary" /><span>{factor.friendly_name || "Authenticator app"}</span><span className="ml-auto text-muted-foreground">Verified</span><Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void removeFactor(factor.id)}>Remove</Button></div>)}
        {verifiedFactors.length < 5 && <Button className="w-full" variant="outline" disabled={busy} onClick={() => void startEnrollment()}>{busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{verifiedFactors.length ? "Add backup authenticator" : "Set up authenticator"}</Button>}
        {!verifiedFactors.length && <p className="text-sm text-muted-foreground">You can choose when to enroll before the organization’s phased rollout. Once enabled, authenticator verification is required at each sign-in until the factor is removed.</p>}
      </>}
      {!factorsLoading && !factorLoadError && mfaRequired && verifiedFactors.length > 0 && !challengeId && !enrolling && <div className="space-y-2">
        <p className="text-sm">Choose an enrolled authenticator to continue.</p>
        {verifiedFactors.map((factor) => <Button key={factor.id} type="button" variant="outline" className="w-full" disabled={busy} onClick={() => void startChallenge(factor.id)}>{factor.friendly_name || "Authenticator app"}</Button>)}
      </div>}
      {!mfaRequired && <Button variant="ghost" className="w-full" onClick={() => navigate(returnTo)}><ArrowLeft className="mr-2 h-4 w-4" />Return</Button>}
      {mfa?.enforcement_required && <p className="text-center text-xs text-muted-foreground">MFA enforcement is enabled for your account. Keep at least one authenticator enrolled.</p>}
    </Card>
  </main>;
}
