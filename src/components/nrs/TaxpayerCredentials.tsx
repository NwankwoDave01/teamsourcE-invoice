import { useState } from "react";
import { Loader2, RefreshCw, ShieldCheck, Unplug } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
      setNotice("Keys saved.");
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
      setNotice(`Keys and certificate removed from ${modeName} mode.`);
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
      setNotice("Certificate saved.");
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

  return <Card className="space-y-4 p-6 shadow-elegant-sm" role="region" aria-labelledby="taxpayer-heading">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <h3 id="taxpayer-heading" className="text-base font-semibold">Keys and certificate</h3>
        <p className="mt-1 text-sm text-muted-foreground">These let TeamSource sign invoices for {companyName}. Testing and live use separate keys.</p>
      </div>
      <Button variant="outline" size="sm" onClick={() => void status.refetch()} disabled={busy || status.isFetching}>
        <RefreshCw className="mr-2 h-4 w-4" /> Refresh
      </Button>
    </div>
    {environmentUnsaved && <p role="alert" className="text-sm text-warning">You changed the mode. Save NRS details first, then add the keys for that mode.</p>}
    {status.isFetching && <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Checking what is saved…</p>}
    {status.isError && <p role="alert" className="text-sm text-destructive">{status.error.message}</p>}
    {metadata && !status.isError && <>
      {!scopeMatches && <p role="alert" className="text-sm text-destructive">The mode was changed somewhere else. Refresh the page before making changes.</p>}
      <dl className="grid gap-3 text-sm sm:grid-cols-4">
        <Metadata label="API key" value={yesNo(metadata.api_key_configured, "Saved", "Not saved")} />
        <Metadata label="API secret" value={yesNo(metadata.api_secret_configured, "Saved", "Not saved")} />
        <Metadata label="Certificate" value={yesNo(metadata.crypto_configured, "Saved", "Not saved")} />
        <Metadata label="Certificate check" value={cryptoStatusLabel(metadata.crypto_status)} />
      </dl>
      {metadata.last_error && <p className="text-xs text-muted-foreground">NRS did not accept these keys the last time they were checked.</p>}
      {metadata.crypto_validation_error && <p role="alert" className="text-sm text-destructive">{metadata.crypto_validation_error}</p>}
    </>}
    {admin ? <form onSubmit={saveCredentials} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor="taxpayer-api-key">API key</Label><Input id="taxpayer-api-key" type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} disabled={blocked} maxLength={4096} /></div>
        <div className="space-y-1.5"><Label htmlFor="taxpayer-api-secret">API secret</Label><Input id="taxpayer-api-secret" type="password" autoComplete="new-password" value={apiSecret} onChange={(e) => setApiSecret(e.target.value)} disabled={blocked} maxLength={4096} /></div>
      </div>
      <p className="flex items-start gap-2 text-xs text-muted-foreground"><ShieldCheck className="h-4 w-4 shrink-0" /> Saved keys are never shown again, not even to you. To change them, enter new ones.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={blocked || !apiKey.trim() || !apiSecret.trim()}>{save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save keys</Button>
        <Button type="button" variant="outline" disabled={blocked || !(metadata?.api_key_configured || metadata?.api_secret_configured || metadata?.taxpayer_password_configured)} onClick={() => setConfirmDisconnect(true)}><Unplug className="mr-2 h-4 w-4" />Remove keys and certificate</Button>
      </div>
    </form> : <p className="text-sm text-muted-foreground">Only a company administrator can change these.</p>}
    <div className="space-y-4 border-t border-border pt-4">
      <h4 className="text-sm font-semibold">Certificate</h4>
      <p className="text-sm text-muted-foreground">Open the crypto_keys.txt file you downloaded from NRS and copy its public_key and certificate values here.</p>
      {admin && <form onSubmit={saveCryptoValues} className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5"><Label htmlFor="taxpayer-public-key">Public key</Label><Input id="taxpayer-public-key" type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" value={publicKey} onChange={(e) => setPublicKey(e.target.value)} disabled={blocked} /></div>
          <div className="space-y-1.5"><Label htmlFor="taxpayer-certificate">Certificate</Label><Input id="taxpayer-certificate" type="password" autoComplete="new-password" data-1p-ignore data-lpignore="true" value={certificate} onChange={(e) => setCertificate(e.target.value)} disabled={blocked} /></div>
        </div>
        <p className="text-xs text-muted-foreground">The check looks at the format only. NRS checks the certificate itself when an invoice is sent.</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={blocked || !publicKey.trim() || !certificate.trim()}>{saveCrypto.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Save certificate</Button>
          <Button type="button" variant="outline" disabled={blocked || metadata?.crypto_configured !== true} onClick={() => void checkCryptoFormat()}>{validateCrypto.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Check saved certificate</Button>
        </div>
      </form>}
    </div>
    {notice && <p role="status" className="text-sm text-foreground">{notice}</p>}
    {failure && <p role="alert" className="text-sm text-destructive">{failure}</p>}
    <AlertDialog open={confirmDisconnect} onOpenChange={(open) => { if (!busy) setConfirmDisconnect(open); }}>
      <AlertDialogContent>
        <AlertDialogHeader><AlertDialogTitle>Remove keys and certificate?</AlertDialogTitle><AlertDialogDescription>{companyName} won't be able to send invoices in {modeName} mode until new ones are added. The other mode is not affected.</AlertDialogDescription></AlertDialogHeader>
        <AlertDialogFooter><AlertDialogCancel disabled={busy}>Cancel</AlertDialogCancel><Button variant="destructive" disabled={blocked} onClick={() => void removeCredentials()}>{disconnect.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}Remove</Button></AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </Card>;
}

function yesNo(v: boolean | null, yes: string, no: string) {
  return v === null ? "Not known" : v ? yes : no;
}

function Metadata({ label, value }: { label: string; value: string }) {
  return <div><dt className="text-muted-foreground">{label}</dt><dd className="mt-1 font-medium break-words">{value}</dd></div>;
}
