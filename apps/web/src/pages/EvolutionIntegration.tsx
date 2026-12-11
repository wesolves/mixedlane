import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { QrCode } from "lucide-react";
import { toast } from "sonner";
import type { EvolutionSettingsInfo, WhatsappSession } from "@mixedlane/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useOrg } from "@/lib/auth";
import { api } from "@/lib/api";

const evolution = api.whatsapp.evolution;

export function EvolutionIntegration() {
  const { org } = useOrg();
  const qc = useQueryClient();
  const key = ["whatsapp", org?.id, "evolution"];
  const settings = useQuery({ queryKey: [...key, "settings"], queryFn: evolution.settings });
  const enabled = !!settings.data?.configured;
  const accounts = useQuery({ queryKey: [...key, "accounts"], queryFn: evolution.accounts, enabled, refetchInterval: 8000 });
  const available = useQuery({ queryKey: [...key, "available"], queryFn: evolution.available, enabled });
  const [name, setName] = useState("");
  const [instance, setInstance] = useState("");
  const [pair, setPair] = useState<string>();
  const [remove, setRemove] = useState<WhatsappSession>();
  const qr = useQuery({ queryKey: [...key, "qr", pair], queryFn: () => evolution.qr(pair!), enabled: !!pair, refetchInterval: 6000, retry: false, gcTime: 0 });
  useEffect(() => {
    if (pair && (qr.data?.status === "open" || accounts.data?.some((account) => account.id === pair && account.status === "ready"))) setPair(undefined);
  }, [pair, accounts.data, qr.data?.status]);
  const action = useMutation({
    mutationFn: (operation: () => Promise<unknown>) => operation(),
    onError: (error: Error) => toast.error(error.message),
    onSettled: () => qc.invalidateQueries({ queryKey: ["whatsapp", org?.id] }),
  });

  return <section className="space-y-3 border-t pt-5" aria-label="Evolution API">
    <h3 className="text-sm font-semibold">Evolution API</h3>
    {settings.error && <p role="alert" className="text-sm text-destructive">{settings.error.message}</p>}
    {settings.data && <EvolutionConnection key={settings.data.baseUrl + settings.data.callbackUrl} info={settings.data} pending={action.isPending}
      run={async (input, test) => {
        if (test) {
          await action.mutateAsync(() => evolution.test(input));
          toast.success("Evolution API connection verified");
        } else {
          await action.mutateAsync(() => evolution.save(input));
          toast.success("Evolution API settings saved");
        }
      }} />}
    {enabled && <div className="space-y-3">
      {accounts.error && <p role="alert" className="text-sm text-destructive">{accounts.error.message}</p>}
      {accounts.data?.map((account) => <div key={account.id} className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">{account.name}</p><p className="text-xs text-muted-foreground">{account.status}{account.phone ? ` · +${account.phone}` : ""}</p>
          {account.lastError && <p className="text-xs text-destructive">{account.lastError}</p>}
        </div>
        {account.status === "setup needed" && <Button type="button" variant="outline" size="sm" disabled={action.isPending} onClick={() => action.mutate(() => evolution.start(account.id))}>Finish setup</Button>}
        {account.status !== "ready" && account.status !== "setup needed" && <Button type="button" variant="outline" size="sm" onClick={() => setPair(account.id)}><QrCode /> Scan QR</Button>}
        <Button type="button" size="sm" variant="ghost" onClick={() => setRemove(account)}>Disconnect</Button>
      </div>)}
      <div className="grid gap-3 md:grid-cols-2">
        <form className="flex gap-2" onSubmit={(event) => {
          event.preventDefault();
          action.mutate(async () => { const account = await evolution.create(name); setName(""); setPair(account.id); });
        }}>
          <Input aria-label="New Evolution instance name" placeholder="New instance name" value={name} onChange={(event) => setName(event.target.value)} pattern="[a-zA-Z0-9-]{3,25}" required />
          <Button disabled={action.isPending}>Create instance</Button>
        </form>
        {!!available.data?.length && <form className="flex gap-2" onSubmit={(event) => {
          event.preventDefault();
          action.mutate(async () => { await evolution.link(instance); setInstance(""); });
        }}>
          <select aria-label="Existing Evolution instance" className="h-9 min-w-0 flex-1 rounded-md border bg-background px-2 text-sm" value={instance} onChange={(event) => setInstance(event.target.value)} required>
            <option value="">Select existing instance</option>
            {available.data.map((entry) => <option key={entry.name} value={entry.name}>{entry.name} ({entry.status})</option>)}
          </select>
          <Button variant="outline" disabled={action.isPending}>Link instance</Button>
        </form>}
      </div>
      {available.error && <p role="alert" className="text-sm text-destructive">{available.error.message}</p>}
    </div>}
    <Dialog open={!!pair} onOpenChange={(open) => { if (!open) setPair(undefined); }}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader><DialogTitle>Pair Evolution account</DialogTitle><DialogDescription>In WhatsApp, open Linked devices and scan the QR code.</DialogDescription></DialogHeader>
        {qr.data?.qrCode ? <img src={qr.data.qrCode} alt="Evolution API pairing QR code" className="mx-auto size-64 bg-white p-2" /> : <p role="status" className="text-sm text-muted-foreground">{qr.error?.message ?? "Waiting for QR code…"}</p>}
      </DialogContent>
    </Dialog>
    <Dialog open={!!remove} onOpenChange={(open) => { if (!open) setRemove(undefined); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Disconnect {remove?.name}?</DialogTitle><DialogDescription>Pending drafts for this number will be removed. Tickets already created stay in Mixedlane. Linked instances remain in Evolution API.</DialogDescription></DialogHeader>
        <Button variant="destructive" disabled={action.isPending} onClick={() => {
          if (remove) action.mutate(async () => { await evolution.remove(remove.id); setRemove(undefined); });
        }}>Disconnect account</Button>
      </DialogContent>
    </Dialog>
  </section>;
}

function EvolutionConnection({ info, pending, run }: { info: EvolutionSettingsInfo; pending: boolean; run: (input: { baseUrl: string; callbackUrl: string; apiKey?: string }, test: boolean) => Promise<void> }) {
  const [baseUrl, setBaseUrl] = useState(info.baseUrl);
  const [callbackUrl, setCallbackUrl] = useState(info.callbackUrl);
  const [apiKey, setApiKey] = useState("");
  return <form className="space-y-3" onSubmit={(event) => {
    event.preventDefault();
    const test = (event.nativeEvent as SubmitEvent).submitter?.getAttribute("value") === "test";
    void run({ baseUrl, callbackUrl, apiKey: apiKey || undefined }, test).then(() => { if (!test) setApiKey(""); }).catch(() => {});
  }}>
    <div className="grid gap-3 lg:grid-cols-3">
      <label className="space-y-1 text-sm">Gateway URL<Input type="url" placeholder="https://evolution.example.com" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} required /></label>
      <label className="space-y-1 text-sm">Evolution API key<Input type="password" autoComplete="new-password" placeholder={info.configured ? "Leave blank to keep saved key" : "API key"} value={apiKey} onChange={(event) => setApiKey(event.target.value)} required={!info.configured} /></label>
      <label className="space-y-1 text-sm">Mixedlane callback URL<Input type="url" value={callbackUrl} onChange={(event) => setCallbackUrl(event.target.value)} required /></label>
    </div>
    <div className="flex gap-2"><Button size="sm" disabled={pending}>Save Evolution settings</Button><Button size="sm" value="test" variant="outline" disabled={pending}>Test connection</Button></div>
  </form>;
}
