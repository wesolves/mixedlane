import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { TYPE_LABELS, type Project, type Sprint, type WorkItemSummary } from "@mixedlane/shared";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { StatusIcon, TypeIcon } from "@/components/common";
import { paths, useProjectScope } from "@/lib/project";
import { AgentBadge, UpdatedTime } from "@/components/item/TicketMetadata";
import { groupItems, groupOptions } from "@/lib/work-groups";

/** Flat view over the complete permission-filtered project tree, including every nested ticket. */
export function ProjectTickets({ project, items, sprints = [], completed = false }: { project: Project; items: WorkItemSummary[]; sprints?: Sprint[]; completed?: boolean }) {
  const { statusById } = useProjectScope();
  const [params, setParams] = useSearchParams();
  const search = params.get("q") ?? "";
  const status = params.get("status") ?? "";
  const type = params.get("type") ?? "";
  const assignee = params.get("assignee") ?? "";
  const sprint = params.get("sprint") ?? "";
  const scope = completed ? "completed" : params.get("scope") ?? "";
  const group = params.get("group") ?? "";
  const sort = params.get("sort") ?? "updated_desc";
  const [page, setPage] = useState(0);
  const [size, setSize] = useState(20);
  const setFilter = (key: string, value: string) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(key, value);
      else next.delete(key);
      return next;
    }, { replace: true });
    setPage(0);
  };
  const needle = search.trim().toLocaleLowerCase();
  const matchesScope = (id: string) => scope !== "open" && scope !== "completed" || (statusById(id).category === "done") === (scope === "completed");
  const filtered = items.filter((i) => matchesScope(i.status) && (!status || i.status === status) && (!type || i.type === type)
    && (!sprint || (i.sprintId ?? "backlog") === sprint)
    && (!assignee || (assignee === "__unassigned" ? !i.assignee : i.assignee === assignee))
    && (!needle || i.title.toLocaleLowerCase().includes(needle) || i.key.toLocaleLowerCase().includes(needle)))
    .sort((a, b) => {
      const order = sort.startsWith("title") ? a.title.localeCompare(b.title)
        : Date.parse(sort.startsWith("created") ? a.createdAt : a.updatedAt) - Date.parse(sort.startsWith("created") ? b.createdAt : b.updatedAt);
      return (sort.endsWith("desc") ? -order : order) || a.key.localeCompare(b.key);
    });
  const pages = Math.max(1, Math.ceil(filtered.length / size));
  const current = Math.min(page, pages - 1);
  const ordered = group ? groupItems(filtered, items, group).flatMap((bucket) => bucket.items) : filtered;
  const visible = ordered.slice(current * size, (current + 1) * size);
  const assignees = [...new Set(items.flatMap((i) => i.assignee ? [i.assignee] : []))].sort();
  const selectClass = "h-9 max-w-full rounded-md border bg-background px-2 text-sm";
  const reset = () => { setParams(completed ? {} : { view: "all" }, { replace: true }); setPage(0); };
  const title = completed ? "Completed" : scope === "open" ? "Open tickets" : "All tickets";
  const groups = groupItems(visible, items, group);

  return <section aria-label={title} className="min-w-0 space-y-3">
    <h2 className="font-semibold">{title} <span className="font-normal text-muted-foreground">({filtered.length})</span></h2>
    <div className="flex flex-wrap gap-2">
      <Input aria-label="Search ticket titles or keys" className="min-w-48 flex-1" placeholder="Search title or key…" value={search} onChange={(e) => setFilter("q", e.target.value)} />
      <select aria-label="Filter tickets by status" className={selectClass} value={status} onChange={(e) => setFilter("status", e.target.value)}>
        <option value="">All statuses</option>{project.statuses.filter((s) => matchesScope(s.id)).map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <select aria-label="Filter tickets by type" className={selectClass} value={type} onChange={(e) => setFilter("type", e.target.value)}>
        <option value="">All types</option>{project.itemTypes.map((t) => <option key={t} value={t}>{TYPE_LABELS[t]}</option>)}
      </select>
      <select aria-label="Filter tickets by assignee" className={selectClass} value={assignee} onChange={(e) => setFilter("assignee", e.target.value)}>
        <option value="">All assignees</option><option value="__unassigned">Unassigned</option>{assignees.map((a) => <option key={a} value={a}>{a}</option>)}
      </select>
      {sprints.length > 0 && <select aria-label="Filter tickets by sprint" className={selectClass} value={sprint} onChange={(e) => setFilter("sprint", e.target.value)}>
        <option value="">All sprints</option><option value="backlog">No sprint</option>{sprints.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>}
      <select aria-label="Group by" className={selectClass} value={group} onChange={(e) => setFilter("group", e.target.value)}>
        {Object.entries(groupOptions).map(([id, label]) => <option key={id} value={id}>{id ? label : "Group by"}</option>)}
      </select>
      <select aria-label="Sort tickets" className={selectClass} value={sort} onChange={(e) => setFilter("sort", e.target.value)}>
        <option value="updated_desc">Recently updated</option><option value="updated_asc">Least recently updated</option>
        <option value="created_desc">Newest created</option><option value="created_asc">Oldest created</option>
        <option value="title_asc">Title A–Z</option><option value="title_desc">Title Z–A</option>
      </select>
      <Button variant="ghost" onClick={reset}>Reset filters</Button>
    </div>
    {groups.map((bucket) => <div key={bucket.key} className="divide-y overflow-hidden rounded-xl border bg-card">
      {group && <h3 className="px-4 py-2 text-sm font-medium">{bucket.label}</h3>}
      {bucket.items.map((i) => <div key={i.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm hover:bg-muted/40">
        <Link to={paths.item(project.key, i)} className="flex min-w-52 flex-1 items-center gap-2 rounded-sm font-medium hover:text-primary focus-visible:outline-ring">
          <TypeIcon type={i.type} /><span className="shrink-0 whitespace-nowrap font-mono text-xs text-muted-foreground">{i.key}</span>
          <span className="min-w-0 break-words">{i.title}</span>
        </Link>
        <AgentBadge item={i} />
        <UpdatedTime value={i.updatedAt} />
        <span className="flex items-center gap-1.5 text-xs"><StatusIcon status={statusById(i.status)} />{statusById(i.status).name}</span>
      </div>)}
    </div>)}
    {!visible.length && <p role="status" className="rounded-xl border border-dashed p-6 text-sm text-muted-foreground">{completed ? "No completed tickets match this view." : "No tickets match this view."}</p>}
    <nav aria-label="Ticket list pages" className="flex flex-wrap items-center gap-2">
      <label className="flex items-center gap-2 text-xs text-muted-foreground">Per page
        <select aria-label="Tickets per page" className={selectClass} value={size} onChange={(e) => { setSize(Number(e.target.value)); setPage(0); }}>
          {[10, 20, 50].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
      <span className="text-xs text-muted-foreground" aria-live="polite">Page {current + 1} of {pages} · {filtered.length} tickets</span>
      <div className="ml-auto flex gap-2">
        <Button size="sm" variant="outline" disabled={!current} onClick={() => setPage(current - 1)}>Previous</Button>
        <Button size="sm" variant="outline" disabled={current >= pages - 1} onClick={() => setPage(current + 1)}>Next</Button>
      </div>
    </nav>
  </section>;
}
