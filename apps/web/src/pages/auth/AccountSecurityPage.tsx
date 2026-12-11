import { useEffect, useState, type FormEvent } from "react";
import { Link, Navigate, useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { api } from "@/lib/api";
import { useAuth } from "@/lib/auth";
import { copyText } from "@/lib/clipboard";
import { finishVerification, useVerificationPrompt } from "@/lib/reauthentication";

function ProofFields({ password, code, factor, setPassword, setCode }: {
  password: string; code: string; factor: boolean;
  setPassword: (value: string) => void; setCode: (value: string) => void;
}) {
  return <>
    <label className="block space-y-1 text-sm">Current password<Input type="password" autoComplete="current-password" autoFocus required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
    {factor && <label className="block space-y-1 text-sm">Authenticator or recovery code<Input autoComplete="one-time-code" required value={code} onChange={(event) => setCode(event.target.value)} /></label>}
  </>;
}

export function VerificationPrompt() {
  const open = useVerificationPrompt();
  const { user, reload } = useAuth();
  useEffect(() => {
    if (open && !user) finishVerification(false);
  }, [open, user]);
  return <Dialog open={open && !!user} onOpenChange={(next) => { if (!next) finishVerification(false); }}>
    {open && user && <VerificationForm key={user.id} enabled={!!user.twoFactorEnabled} onVerify={() => { finishVerification(true); void reload().catch(() => {}); }} />}
  </Dialog>;
}

function VerificationForm({ enabled, onVerify }: { enabled: boolean; onVerify: () => void }) {
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  return <DialogContent>
    <DialogHeader><DialogTitle>Confirm your identity</DialogTitle><DialogDescription>Verify your account to continue with this security change.</DialogDescription></DialogHeader>
    <form className="space-y-3" onSubmit={async (event) => {
      event.preventDefault();
      setPending(true);
      setError("");
      try { await api.auth.reauthenticate({ password, code: code || undefined }); onVerify(); }
      catch (error) { setError((error as Error).message); }
      finally { setPending(false); }
    }}>
      <ProofFields password={password} code={code} factor={enabled} setPassword={setPassword} setCode={setCode} />
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <Button disabled={pending}>Verify</Button>
    </form>
  </DialogContent>;
}

export function AccountSecurityPage() {
  const location = useLocation();
  const { status, user } = useAuth();
  const from = (location.state as { from?: string } | null)?.from;
  const back = from?.startsWith("/") && !from.startsWith("//") ? from : "/";
  if (status === "loading") return <p role="status" className="p-8 text-sm">Loading account…</p>;
  if (!user) return <Navigate to="/login" state={{ from: "/account/security" }} replace />;
  return <main className="min-h-screen bg-background p-4 sm:p-8">
    <div className="mx-auto max-w-xl space-y-4">
      <Button asChild variant="ghost" size="sm"><Link to={back}>Back to workspace</Link></Button>
      <header className="flex items-center gap-3"><ShieldCheck className="size-6 text-primary" /><h1 className="text-xl font-semibold">Account security</h1></header>
      <SecuritySettings key={user.id} />
    </div>
  </main>;
}

function SecuritySettings() {
  const { user, orgs, reload } = useAuth();
  const enabled = !!user?.twoFactorEnabled;
  const required = orgs.some((org) => org.requireTwoFactor);
  const [action, setAction] = useState<"setup" | "recovery" | "disable" | "verify">();
  const [setup, setSetup] = useState<{ challenge: string; secret: string }>();
  const [codes, setCodes] = useState<string[]>([]);
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const resetForm = () => { setPassword(""); setCode(""); setError(""); };
  const selectAction = (next: typeof action) => { resetForm(); setCodes([]); setSetup(undefined); setAction(next); };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (pending) return;
    setPending(true);
    setError("");
    try {
      if (setup) {
        setCodes((await api.auth.confirmTwoFactor(setup.challenge, code)).recoveryCodes);
        selectAfterSave("Two-factor authentication is on");
      } else if (action === "setup") {
        setSetup(await api.auth.setupTwoFactor({ password, code: code || undefined }));
        resetForm();
      } else if (action === "recovery") {
        setCodes((await api.auth.regenerateRecovery({ password, code })).recoveryCodes);
        selectAfterSave("Recovery codes replaced");
      } else if (action === "disable") {
        await api.auth.disableTwoFactor({ password, code });
        selectAfterSave("Two-factor authentication is off");
      } else if (action === "verify") {
        await api.auth.reauthenticate({ password, code });
        selectAfterSave("Session verified");
      }
      await reload();
    } catch (error) { setError((error as Error).message); }
    finally { setPending(false); }
  };

  function selectAfterSave(message: string) {
    setAction(undefined);
    setSetup(undefined);
    resetForm();
    toast.success(message);
  }

  return <section className="space-y-4 rounded-xl border bg-card p-5">
    <div>
      <h2 className="font-semibold">Two-factor authentication</h2>
      <p className="mt-1 text-sm text-muted-foreground">{enabled ? "On · Authenticator app" : "Off"}</p>
      {required && <p className="mt-1 text-sm text-muted-foreground">At least one of your organizations requires two-factor authentication.</p>}
    </div>
    {!!codes.length && <section className="space-y-3 rounded-md border p-3">
      <h3 className="font-medium">Save your recovery codes</h3>
      <p className="text-sm text-muted-foreground">Each code works once. Store these somewhere you can access if you lose your authenticator.</p>
      <pre className="overflow-x-auto rounded bg-muted p-3 text-xs">{codes.join("\n")}</pre>
      <div className="flex gap-2"><Button type="button" size="sm" variant="outline" onClick={async () => {
        if (await copyText(codes.join("\n"))) toast.success("Recovery codes copied");
        else toast.error("Could not copy recovery codes");
      }}>Copy codes</Button><Button type="button" size="sm" onClick={() => setCodes([])}>Done</Button></div>
    </section>}
    {!action && <div className="flex flex-wrap gap-2">
      <Button onClick={() => selectAction("setup")}>{enabled ? "Replace authenticator" : "Set up authenticator"}</Button>
      {enabled && <Button variant="outline" onClick={() => selectAction("recovery")}>New recovery codes</Button>}
      {enabled && !user?.twoFactorVerified && <Button variant="outline" onClick={() => selectAction("verify")}>Verify this session</Button>}
      {enabled && !required && <Button variant="ghost" onClick={() => selectAction("disable")}>Turn off 2FA</Button>}
    </div>}
    {action && <form className="space-y-3" onSubmit={submit}>
      {setup ? <>
        <p className="text-sm">In your authenticator app, add a time-based account for Mixedlane using this setup key.</p>
        <code className="block break-all rounded bg-muted p-2">{setup.secret}</code>
        <label className="block space-y-1 text-sm">Code from the new authenticator<Input autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required value={code} onChange={(event) => setCode(event.target.value)} /></label>
      </> : <>
        {action === "recovery" && <p className="text-sm">Generating new codes expires your current recovery codes.</p>}
        <ProofFields password={password} code={code} factor={enabled} setPassword={setPassword} setCode={setCode} />
      </>}
      <div className="flex gap-2">
        <Button disabled={pending} variant={action === "disable" ? "destructive" : "default"}>
          {setup ? "Confirm setup" : action === "setup" ? "Continue" : action === "recovery" ? "Generate codes" : action === "verify" ? "Verify session" : "Turn off 2FA"}
        </Button>
        <Button type="button" variant="ghost" disabled={pending} onClick={() => selectAction(undefined)}>Cancel</Button>
      </div>
    </form>}
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
  </section>;
}
