import { Link, useOutletContext } from "react-router-dom";
import { ArrowRight, CalendarClock, CircleCheck, Layers3, SquareKanban } from "lucide-react";
import { TYPE_PLURALS, type WorkItemSummary } from "@mixedlane/shared";
import { Button } from "@/components/ui/button";
import { StatusPill, TypeIcon } from "@/components/common";
import { AgentBadge, UpdatedTime } from "@/components/item/TicketMetadata";
import { DueDate } from "@/components/item/ItemViews";
import { useSprints } from "@/hooks/queries";
import { paths, useProjectScope } from "@/lib/project";
import type { ProjectOutletContext } from "./ProjectLayout";

export function OverviewPage() {
  const { project, tree } = useOutletContext<ProjectOutletContext>();
  const { statusById } = useProjectScope();
  const { data: sprints = [], isPending, error } = useSprints(project.key);
  const active = sprints.find((sprint) => sprint.state === "active");
  const done = (item: WorkItemSummary) => statusById(item.status).category === "done";
  const open = tree.filter((item) => !done(item));
  const sprintItems = active ? tree.filter((item) => item.sprintId === active.id) : [];
  const recent = [...open].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || a.key.localeCompare(b.key)).slice(0, 5);
  const upcoming = open.filter((item) => item.dueDate).sort((a, b) => a.dueDate!.localeCompare(b.dueDate!)).slice(0, 5);
  const allTickets = paths.project(project.key, "list") + "?view=all";
  const link = (item: WorkItemSummary) => paths.item(project.key, item);

  return <main className="min-h-0 flex-1 overflow-y-auto">
    <div className="mx-auto max-w-7xl space-y-6 p-4 sm:p-6">
      <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-5">
        <div className="min-w-0 space-y-1">
          <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><SquareKanban className="size-4" />Active sprint</p>
          <h2 className="text-xl font-semibold">{active?.name ?? (isPending ? "Loading sprint…" : error ? "Sprint unavailable" : "No active sprint")}</h2>
          {active && <p className="text-sm text-muted-foreground">{active.startDate} – {active.endDate} · {sprintItems.filter(done).length} of {sprintItems.length} completed</p>}
          {active?.goal && <p className="text-sm">{active.goal}</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline"><Link to={paths.project(project.key, "sprints")}>Sprints</Link></Button>
          <Button asChild><Link to={paths.project(project.key, "board")}>Open board <ArrowRight className="size-4" /></Link></Button>
        </div>
      </section>
      <div className="flex flex-wrap gap-2">
        <Button asChild size="sm" variant="outline"><Link to={allTickets}>All tickets <span className="text-muted-foreground">{tree.length}</span></Link></Button>
        <Button asChild size="sm" variant="outline"><Link to={paths.project(project.key, "completed")}><CircleCheck className="size-4" /> Completed <span className="text-muted-foreground">{tree.length - open.length}</span></Link></Button>
      </div>
      {(["epic", "milestone"] as const).filter((type) => project.itemTypes.includes(type)).map((type) => {
        const items = open.filter((item) => item.type === type).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
        return <details key={type} open={type === "epic" || !project.itemTypes.includes("epic")} className="rounded-xl border bg-card">
          <summary className="cursor-pointer px-4 py-3 font-medium"><Layers3 className="mr-2 inline size-4" />{TYPE_PLURALS[type]} <span className="ml-1 text-sm text-muted-foreground">{items.length} open</span></summary>
          <div className="divide-y border-t">
            {items.slice(0, 6).map((item) => <div key={item.id} className="flex flex-wrap items-center gap-3 px-4 py-2.5 text-sm">
              <Link className="flex min-w-48 flex-1 items-center gap-2 text-left font-medium hover:text-primary" to={link(item)}>
                <TypeIcon type={item.type} /><span className="shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground">{item.key}</span><span>{item.title}</span>
              </Link>
              <AgentBadge item={item} /><StatusPill status={statusById(item.status)} />
            </div>)}
            {!items.length && <p className="px-4 py-3 text-sm text-muted-foreground">No open {TYPE_PLURALS[type].toLowerCase()}.</p>}
            {items.length > 6 && <Link className="block px-4 py-3 text-sm font-medium text-primary" to={allTickets + "&scope=open&type=" + type}>View open {TYPE_PLURALS[type].toLowerCase()}</Link>}
          </div>
        </details>;
      })}
      <div className="grid gap-4 lg:grid-cols-2">
        <section className="min-w-0 rounded-xl border bg-card">
          <h2 className="border-b px-4 py-3 font-medium">Recently updated</h2>
          <div className="divide-y">
            {recent.map((item) => <div key={item.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm">
              <Link to={link(item)} className="min-w-48 flex-1 font-medium hover:text-primary">{item.title}</Link><AgentBadge item={item} /><UpdatedTime value={item.updatedAt} />
            </div>)}
            {!recent.length && <p className="px-4 py-3 text-sm text-muted-foreground">No open tickets.</p>}
          </div>
        </section>
        <section className="min-w-0 rounded-xl border bg-card">
          <h2 className="flex items-center gap-2 border-b px-4 py-3 font-medium"><CalendarClock className="size-4" /> Upcoming</h2>
          <div className="divide-y">
            {upcoming.map((item) => <Link key={item.id} to={link(item)} className="flex items-center justify-between gap-3 px-4 py-2.5 text-sm font-medium hover:text-primary">
              <span>{item.title}</span><DueDate date={item.dueDate!} className="shrink-0" />
            </Link>)}
            {!upcoming.length && <p className="px-4 py-3 text-sm text-muted-foreground">No open tickets with due dates.</p>}
          </div>
        </section>
      </div>
    </div>
  </main>;
}
