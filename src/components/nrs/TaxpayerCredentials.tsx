import { useState } from "react";
import { KeyRound, Loader2, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { HuePill } from "@/components/accounting/AccountingLook";
import { SettingsCard } from "@/components/settings/SettingsCard";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertDialog, AlertDialogContent, AlertDialogHeader, AlertDialogTitle, AlertDialogDescription, AlertDialogFooter, AlertDialogCancel } from "@/components/ui/alert-dialog";
import { useAuth } from "@/contexts/AuthContext";
import { useDisconnectNrsCredentials, useNrsCredentialStatus, useSaveNrsCredentials, useSaveNrsCrypto, useValidateNrsCrypto } from "@/hooks/useNrsCredentials";
import { canAdministerCredentials, cryptoStatusLabel } from "@/lib/nrs/credentialContract";

export function TaxpayerCredentials({ companyName, environment, environmentUnsaved }: {
  companyName: string; environment: string; environmentUnsaved: boolean;
}) {
  const { companyId, roles } = useAuth();
  const status = useNrsCredentialStatus(environment);
  const save = useSaveNrsCredentials();
  const disconnect = useDisconnectNrsCredentials();
  const saveCrypto = useSaveNrsCrypto(environment);
  const validateCrypto = useValidateNrsCrypto(environment);
  const [publicKey, setPublicKey] = useState("");
  const [certificate, setCertificate] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [apiSecret, setApiSecret] = useState("");
  const [notice, setNotice] = useState("");
  const [failure, setFailure] = useState("");
  const [replacing, setReplacing] = useState<"keys" | "certificate" | null>(null);
  const [confirmDisconnect, setConfirmDisconnect] = useState(false);
  const admin = canAdministerCredentials(roles, companyId);
  const modeName = environment === "production" ? "live" : "testing";
  const metadata = status.data;
  const busy = save.isPending || disconnect.isPending || saveCrypto.isPending || validateCrypto.isPending;
  const scopeMatches = metadata?.environment === environment;
  const blocked = !admin || busy || status.isFetching || status.isError || !metadata || !scopeMatches || environmentUnsaved;

  async function saveCredentials(event: React.FormEvent) {
    event.preventDefault();
    if (blocked) return;
    setNotice(""); setFailure("");
    try {
      await save.mutateAsync({ api_key: apiKey, api_secret: apiSecret });
      setNotice("Keys saved."); setReplacing(null);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Keys not saved. Try again.");
    } finally {
      setApiKey(""); setApiSecret(""); save.reset();
    }
  }

  async function removeCredentials() {
    if (blocked) return;
    setNotice(""); setFailure("");
    try {
      await disconnect.mutateAsync();
      setApiKey(""); setApiSecret("");
      setConfirmDisconnect(false);
      setNotice(`Keys and certificate removed from ${modeName}.`);
    } catch (error) {
      setFailure(error instanceof Error ? error.message : "Keys not removed. Try again.");
    }
  }

  async function saveCryptoValues(event: React.FormEvent) {
    event.preventDefault();
    if (blocked) return;
    setNotice(""); setFailure("");
    try {
      await saveCrypto.mutateAsync(() => ({ public_key: publicKey, certificate }));
      setNotice("Certificate saved."); setReplacing(null);
    } catch {
      setFailure("We couldn't confirm that the certificate was saved. Refresh, then try again.");
    } finally {
      setPublicKey(""); setCertificate(""); saveCrypto.reset();
    }
  }

  async function checkCryptoFormat() {
    if (blocked) return;
    setNotice(""); setFailure("");
    try {
      await validateCrypto.mutateAsync();
      setNotice("The certificate was checked. The result is shown above.");
    } catch {
      setFailure("The certificate check did not pass. Copy both values from your NRS file again.");
    } finally { validateCrypto.reset(); }
  }

  const keysSaved = metadata?.api_key_configured === true && metadata.api_secret_configured === true;
  const certificateSaved = metadata?.crypto_configured === true;
  const pill = (saved: boolean) => <HuePill hue={saved ? "green" : "orange"} label={!metadata || !scopeMatches ? "Not known" : saved ? "Saved" : "Not saved"} />;
  // Boxes are open when something is still to be added, and otherwise only after Replace.
  const keysOpen = admin && Boolean(metadata) && (!keysSaved || replacing === "keys");
  const certificateOpen = admin && Boolean(metadata) && (!certificateSaved || replacing === "certificate");
  const swap = (which: "keys" | "certificate") => {
    setNotice(""); setFailure("");
    if (which === "keys") { setApiKey(""); setApiSecret(""); } else { setPublicKey(""); setCertificate(""); }
    setReplacing((now) => now === which ? null : which);
  };
  const replaceButton = (which: "keys" | "certificate", saved: boolean) => admin && saved && (
    <Button type="button" variant="outline" size="sm" disabled={blocked} aria-label={`${replacing === which ? "Cancel replacing" : "Replace"} the ${modeName} ${which}`} onClick={() => swap(which)}>{replacing === which ? "Cancel" : "Replace"}</Button>
  );
  const Mode = modeName === "live" ? "Live" : "Testing";

  return <SettingsCard icon={KeyRound} hue="violet" title="Keys and certificate" note="Saved ones are never shown again, not even to you."
    action={<Button variant="outline" size="sm" onClick={() => void status.refetch()} disabled={busy || status.isFetching}><RefreshCw className="mr-2 h-4 w-4" />Refresh</Button>}>
    <div className="space-y-4">
    {environmentUnsaved && <p role="alert" className="text-sm text-warning">Switching now. The keys for that side show here in a moment.</p>}
    {status.isFetching && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Checking what is saved…</p>}
    {status.isError && <p role="alert" className="text-sm text-destructive">{status.error.message}</p>}
    {metadata && !status.isError && !scopeMatches && <p role="alert" className="text-sm text-destructive">Testing or live was changed somewhere else. Refresh the page before making changes.</p>}

    <div className="border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-56"><h3 className="text-sm font-semibold">{Mode} keys</h3><p className="text-sm text-muted-foreground">Let TeamSource send invoices for {companyName}.</p></div>
        {pill(keysSaved)}{replaceButton("keys", keysSaved)}
      </div>
      {metadata?.last_error && !status.isError && <p className="mt-2 text-sm text-muted-foreground">NRS did not accept these keys the last time they were checked.</p>}
      {keysOpen && <form onSubmit={saveCredentials} className="mt-4 space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="taxpayer-api-key">API key</Label><Input id="taxpayer-api-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} disabled={blocked} maxLength={4096} /></div>
          <div className="space-y-1.5"><Label htmlFor="taxpayer-api-secret">API secret</Label><Input id="taxpayer-api-secret" type="password" autoComplete="new-password" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} disabled={blocked} maxLength={4096} /></div>
        </div>
        <Button type="submit" disabled={blocked || !apiKey.trim() || !apiSecret.trim()}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save keys</Button>
      </form>}
    </div>

    <div className="border-t border-border pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <div className="min-w-0 flex-1 basis-56"><h3 className="text-sm font-semibold">{Mode} certificate</h3><p className="text-sm text-muted-foreground">{certificateSaved ? cryptoStatusLabel(metadata.crypto_status) : "Proves to NRS that an invoice is yours."}</p></div>
        {pill(certificateSaved)}
        {admin && certificateSaved && <Button type="button" variant="outline" size="sm" disabled={blocked} onClick={() => void checkCryptoFormat()}>{validateCrypto.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Check</Button>}
        {replaceButton("certificate", certificateSaved)}
      </div>
      {metadata?.crypto_validation_error && !status.isError && <p role="alert" className="mt-2 text-sm text-destructive">{metadata.crypto_validation_error}</p>}
      {certificateOpen && <form onSubmit={saveCryptoValues} className="mt-4 space-y-4">
        <p className="text-sm text-muted-foreground">Open the crypto_keys.txt file you downloaded from NRS and copy its public_key and certificate values here. We look at the format only; NRS checks the certificate itself when an invoice is sent.</p>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="taxpayer-public-key">Public key</Label><Input id="taxpayer-public-key" type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" value={publicKey} onChange={(e) => setPublicKey(e.target.value)} disabled={blocked} /></div>
          <div className="space-y-1.5"><Label htmlFor="taxpayer-certificate">Certificate</Label><Input id="taxpayer-certificate" type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" value={certificate} onChange={(e) => setCertificate(e.target.value)} disabled={blocked} /></div>
        </div>
        <Button type="submit" disabled={blocked || !publicKey.trim() || !certificate.trim()}>{saveCrypto.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save certificate</Button>
      </form>}
    </div>

    {admin ? (metadata?.api_key_configured || metadata?.api_secret_configured || metadata?.taxpayer_password_configured) && (
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
        <p className="text-sm text-muted-foreground">Removing them stops invoices from being sent {modeName === "live" ? "live" : "in testing"}.</p>
        <Button type="button" variant="outline" size="sm" className="text-destructive hover:text-destructive" disabled={blocked} aria-label="Remove keys and certificate" onClick={() => setConfirmDisconnect(true)}>Remove</Button>
      </div>
    ) : <p className="text-sm text-muted-foreground">Only a company administrator can change these.</p>}
    {notice && <p role="status" className="text-sm text-foreground">{notice}</p>}
    {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
    <AlertDialog open={confirmDisconnect} onOpenChange={(open) => { if (!busy) setConfirmDisconnect(open); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Remove keys and certificate?</AlertDialogTitle><AlertDialogDescription>{companyName} won't be able to send invoices {modeName === "live" ? "live" : "in testing"} until new ones are added. {modeName === "live" ? "Testing" : "Live"} is not affected.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={blocked} onClick={() => void removeCredentials()}>{disconnect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Remove</Button></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </div>
  </SettingsCard>;
}
