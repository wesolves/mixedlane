import { useState, type FormEvent } from "react";
import { Link, useOutletContext } from "react-router-dom";
import type { Sprint, SprintInput } from "@mixedlane/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useSprintAction, useSprints } from "@/hooks/queries";
import { api } from "@/lib/api";
import { paths, useProjectScope } from "@/lib/project";
import { ProjectTickets } from "@/components/project/ProjectTickets";
import type { ProjectOutletContext } from "./ProjectLayout";

const blank: SprintInput = { name: "", goal: "", startDate: "", endDate: "" };

export function CompletedPage() {
  const { project, tree } = useOutletContext<ProjectOutletContext>();
  const { data: sprints } = useSprints(project.key);
  return <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6"><ProjectTickets key={project.id} project={project} items={tree} sprints={sprints} completed /></main>;
}

export function SprintsPage() {
  const { project, tree } = useOutletContext<ProjectOutletContext>();
  const { can, statusById } = useProjectScope();
  const { data: sprints = [], isPending, error, refetch } = useSprints(project.key);
  const action = useSprintAction();
  const [form, setForm] = useState<SprintInput | null>(null);
  const [editing, setEditing] = useState<string>();
  const [closing, setClosing] = useState<Sprint | null>(null);
  const [destination, setDestination] = useState("");
  const active = sprints.find((sprint) => sprint.state === "active");
  const planned = sprints.filter((sprint) => sprint.state === "planned");
  const closed = sprints.filter((sprint) => sprint.state === "closed");
  const admin = can("project.admin");
  const edit = (sprint?: Sprint) => {
    action.reset();
    setEditing(sprint?.id);
    setForm(sprint ? { name: sprint.name, goal: sprint.goal, startDate: sprint.startDate, endDate: sprint.endDate } : blank);
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (form) action.mutate(() => api.sprints.save(project.key, form, editing), { onSuccess: () => setForm(null) });
  };
  const close = (sprint: Sprint) => {
    action.reset();
    setDestination(planned[0]?.id ?? "");
    setClosing(sprint);
  };

  return <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6">
    <div className="mx-auto max-w-4xl space-y-5">
      <div className="flex items-center justify-between gap-3"><h2 className="text-lg font-semibold">Sprints</h2>{admin && <Button onClick={() => edit()}>New sprint</Button>}</div>
      {error && <p role="alert" className="text-sm">{error.message} <Button size="sm" variant="outline" onClick={() => void refetch()}>Retry</Button></p>}
      {isPending && <p role="status" className="text-sm text-muted-foreground">Loading sprints…</p>}
      {!isPending && !error && !sprints.length && <p className="rounded-xl border border-dashed p-5 text-sm text-muted-foreground">No sprints yet.</p>}
      {[...(active ? [active] : []), ...planned, ...closed].map((sprint) => {
        const tickets = tree.filter((item) => item.sprintId === sprint.id);
        const complete = tickets.filter((item) => statusById(item.status).category === "done").length;
        return <section key={sprint.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-4">
          <div className="min-w-0 space-y-1">
            <p className="text-xs text-muted-foreground capitalize">{sprint.state} · {sprint.startDate} – {sprint.endDate}</p>
            <h3 className="font-semibold">{sprint.name}</h3>
            {sprint.goal && <p className="text-sm">{sprint.goal}</p>}
            <p className="text-xs text-muted-foreground">{complete} of {tickets.length} completed</p>
          </div>
          <div className="flex flex-wrap gap-2">
            {sprint.state === "closed" ? <Button asChild variant="outline" size="sm"><Link to={paths.project(project.key, "completed") + "?sprint=" + sprint.id}>Completed tickets</Link></Button>
              : <Button asChild variant="outline" size="sm"><Link to={paths.project(project.key, "board") + "?sprint=" + sprint.id}>View board</Link></Button>}
            {admin && sprint.state !== "closed" && <Button size="sm" variant="outline" onClick={() => edit(sprint)}>Edit</Button>}
            {admin && sprint.state === "planned" && <Button size="sm" disabled={!!active || action.isPending} onClick={() => action.mutate(() => api.sprints.start(project.key, sprint.id))}>Start sprint</Button>}
            {admin && sprint.state === "active" && <Button size="sm" onClick={() => close(sprint)}>Close sprint</Button>}
          </div>
        </section>;
      })}
    </div>
    <Dialog open={!!form} onOpenChange={(open) => { if (!open) setForm(null); }}>
      {form && <DialogContent>
        <DialogHeader><DialogTitle>{editing ? "Edit sprint" : "New sprint"}</DialogTitle></DialogHeader>
        <form onSubmit={submit} className="space-y-3">
          <label className="block space-y-1 text-sm">Name<Input required maxLength={120} value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
          <label className="block space-y-1 text-sm">Goal<Textarea maxLength={2000} value={form.goal} onChange={(e) => setForm({ ...form, goal: e.target.value })} /></label>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1 text-sm">Start date<Input required type="date" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></label>
            <label className="space-y-1 text-sm">End date<Input required type="date" min={form.startDate} value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></label>
          </div>
          <Button disabled={action.isPending}>Save sprint</Button>
        </form>
      </DialogContent>}
    </Dialog>
    <Dialog open={!!closing} onOpenChange={(open) => { if (!open) setClosing(null); }}>
      {closing && <DialogContent>
        <DialogHeader><DialogTitle>Close {closing.name}</DialogTitle></DialogHeader>
        <label className="space-y-1 text-sm">Move unfinished tickets to
          <select className="block h-9 w-full rounded-md border bg-background px-2" value={destination} onChange={(e) => setDestination(e.target.value)}>
            <option value="">Backlog</option>{planned.map((sprint) => <option key={sprint.id} value={sprint.id}>{sprint.name}</option>)}
          </select>
        </label>
        <Button disabled={action.isPending} onClick={() => action.mutate(() => api.sprints.close(project.key, closing.id, destination || null), { onSuccess: () => setClosing(null) })}>Close sprint</Button>
      </DialogContent>}
    </Dialog>
  </main>;
}
