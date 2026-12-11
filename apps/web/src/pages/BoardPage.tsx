import { useMemo } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { Search, X } from "lucide-react";
import { PRIORITIES, PRIORITY_LABELS, TYPE_PLURALS, boardTypes, type ItemType, type WorkItemSummary } from "@mixedlane/shared";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { KanbanBoard } from "@/components/board/KanbanBoard";
import { PriorityIcon, TypeIcon, UserAvatar } from "@/components/common";
import { cn } from "@/lib/utils";
import { groupItems, groupOptions } from "@/lib/work-groups";
import { paths } from "@/lib/project";
import { useSprints } from "@/hooks/queries";
import type { ProjectOutletContext } from "./ProjectLayout";

const ALL = "all";

function ancestorOfType(item: WorkItemSummary, type: ItemType, byId: Map<string, WorkItemSummary>) {
  let cur = item.parentId ? byId.get(item.parentId) : undefined;
  while (cur) {
    if (cur.type === type) return cur;
    cur = cur.parentId ? byId.get(cur.parentId) : undefined;
  }
  return undefined;
}

export function BoardPage() {
  const { project, tree } = useOutletContext<ProjectOutletContext>();
  const { data: sprints = [], isPending, error, refetch } = useSprints(project.key);
  const [params, setParams] = useSearchParams();
  const filter = (key: string) => params.get(key) ?? ALL;
  const change = (key: string, value: string) => setParams((previous) => {
    const next = new URLSearchParams(previous);
    if (!value || (value === ALL && key !== "sprint")) next.delete(key);
    else next.set(key, value);
    if (key === "epic") next.delete("milestone");
    return next;
  }, { replace: true });
  const q = params.get("q") ?? "";
  const types = useMemo(() => boardTypes(project.itemTypes), [project.itemTypes]);
  const type = filter("type");
  const hasEpics = project.itemTypes.includes("epic");
  const hasMilestones = project.itemTypes.includes("milestone");
  const epic = filter("epic");
  const milestone = filter("milestone");
  const assignee = filter("assignee");
  const priority = filter("priority");
  const group = params.get("group") ?? "";
  const selectable = sprints.filter((sprint) => sprint.state !== "closed");
  const active = selectable.find((sprint) => sprint.state === "active");
  const requested = params.get("sprint");
  const selected = requested === ALL || requested === "backlog" || selectable.some((sprint) => sprint.id === requested)
    ? requested! : active?.id ?? ALL;
  const doneStatuses = useMemo(() => new Set(project.statuses.filter((status) => status.category === "done").map((status) => status.id)), [project.statuses]);
  const closedSprints = useMemo(() => new Set(sprints.filter((sprint) => sprint.state === "closed").map((sprint) => sprint.id)), [sprints]);

  const byId = useMemo(() => new Map(tree.map((i) => [i.id, i])), [tree]);
  const epics = tree.filter((i) => i.type === "epic");
  const milestones = tree.filter((i) => i.type === "milestone" && (epic === ALL || i.parentId === epic));
  const assignees = [...new Set(tree.map((i) => i.assignee).filter(Boolean) as string[])].sort();

  const items = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return tree.filter((i) => {
      if (!types.includes(i.type)) return false;
      if (selected === ALL ? doneStatuses.has(i.status)
        : selected === "backlog" ? (i.sprintId !== null && !closedSprints.has(i.sprintId)) || doneStatuses.has(i.status)
        : i.sprintId !== selected || (selected !== active?.id && doneStatuses.has(i.status))) return false;
      if (type !== ALL && i.type !== type) return false;
      if (epic !== ALL && ancestorOfType(i, "epic", byId)?.id !== epic) return false;
      if (milestone !== ALL && ancestorOfType(i, "milestone", byId)?.id !== milestone) return false;
      if (assignee !== ALL && (i.assignee ?? "") !== (assignee === "none" ? "" : assignee)) return false;
      if (priority !== ALL && i.priority !== priority) return false;
      if (needle && !i.title.toLowerCase().includes(needle) && !i.key.toLowerCase().includes(needle)) return false;
      return true;
    });
  }, [tree, byId, q, type, epic, milestone, assignee, priority, types, selected, active?.id, doneStatuses, closedSprints]);

  const contextOf = (item: WorkItemSummary) => {
    const parent = item.parentId ? byId.get(item.parentId) : undefined;
    return parent ? `${parent.key} · ${parent.title}` : undefined;
  };

  const filtered = q || group || type !== ALL || epic !== ALL || milestone !== ALL || assignee !== ALL || priority !== ALL;
  const reset = () => setParams(requested ? { sprint: requested } : {}, { replace: true });
  const renderBoard = (cards: WorkItemSummary[], grouped = false) => <KanbanBoard
    projectKey={project.key} items={cards} contextOf={contextOf} createType={types.includes("task") ? "task" : types[0]}
    sprintId={selected === ALL || selected === "backlog" ? undefined : selected} grouped={grouped}
  />;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-6 py-3">
        <select aria-label="Board sprint" className="h-8 max-w-52 rounded-md border bg-background px-2 text-sm" value={selected} onChange={(e) => change("sprint", e.target.value)}>
          {active && <option value={active.id}>{active.name} (active)</option>}
          <option value={ALL}>All open work</option>
          <option value="backlog">Backlog</option>
          <optgroup label="Planned sprints">{selectable.filter((sprint) => sprint.state === "planned").map((sprint) => <option key={sprint.id} value={sprint.id}>{sprint.name}</option>)}</optgroup>
        </select>
        <Button asChild variant="ghost" size="sm"><Link to={paths.project(project.key, "sprints")}>Sprints</Link></Button>
        <div className="relative">
          <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input aria-label="Filter board cards" value={q} onChange={(e) => change("q", e.target.value)} placeholder="Filter cards…" className="h-8 w-52 pl-8" />
        </div>

        {types.length > 1 && (
        <div className="flex h-8 max-w-full items-center overflow-x-auto rounded-md border p-0.5 scroll-thin">
          {([ALL, ...types] as const).map((t) => (
            <button
              key={t}
              aria-pressed={type === t}
              onClick={() => change("type", t)}
              className={cn(
                "flex h-full shrink-0 items-center gap-1.5 rounded px-2.5 text-xs font-medium text-muted-foreground transition-colors",
                type === t && "bg-muted text-foreground",
              )}
            >
              {t !== ALL && <TypeIcon type={t as ItemType} className="size-3.5" />}
              {t === ALL ? "All" : TYPE_PLURALS[t as ItemType]}
            </button>
          ))}
        </div>
        )}

        {hasEpics && (
        <FilterSelect value={epic} onChange={(v) => change("epic", v)} placeholder="All epics">
          {epics.map((e) => (
            <SelectItem key={e.id} value={e.id}>
              <TypeIcon type="epic" /> {e.title}
            </SelectItem>
          ))}
        </FilterSelect>
        )}
        {hasMilestones && (
        <FilterSelect value={milestone} onChange={(v) => change("milestone", v)} placeholder="All milestones">
          {milestones.map((m) => (
            <SelectItem key={m.id} value={m.id}>
              <TypeIcon type="milestone" /> {m.title}
            </SelectItem>
          ))}
        </FilterSelect>
        )}
        <FilterSelect value={assignee} onChange={(v) => change("assignee", v)} placeholder="Anyone">
          <SelectItem value="none">Unassigned</SelectItem>
          {assignees.map((a) => (
            <SelectItem key={a} value={a}>
              <UserAvatar name={a} className="size-5 text-[9px]" /> {a}
            </SelectItem>
          ))}
        </FilterSelect>
        <FilterSelect value={priority} onChange={(v) => change("priority", v)} placeholder="Any priority">
          {[...PRIORITIES].reverse().map((p) => (
            <SelectItem key={p} value={p}>
              <PriorityIcon priority={p} /> {PRIORITY_LABELS[p]}
            </SelectItem>
          ))}
        </FilterSelect>
        <select aria-label="Group by" className="h-8 rounded-md border bg-background px-2 text-sm" value={group} onChange={(e) => change("group", e.target.value)}>
          {Object.entries(groupOptions).map(([id, label]) => <option key={id} value={id}>{id ? label : "Group by"}</option>)}
        </select>

        {filtered && (
          <Button variant="ghost" size="sm" onClick={reset} className="h-8">
            <X className="size-4" /> Clear
          </Button>
        )}
        <span className="ml-auto text-xs text-muted-foreground">{items.length} {items.length === 1 ? "card" : "cards"}</span>
      </div>

      {error ? <p role="alert" className="px-6 text-sm">{error.message} <Button size="sm" variant="outline" onClick={() => void refetch()}>Retry</Button></p>
        : isPending ? <p role="status" className="px-6 text-sm text-muted-foreground">Loading board…</p>
        : group ? <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-4">
          {groupItems(items, tree, group).map((bucket) => <details key={bucket.key} open>
            <summary className="mx-6 mb-3 cursor-pointer rounded-md border px-3 py-2 text-sm font-medium">{bucket.label} <span className="text-muted-foreground">· {bucket.items.length}</span></summary>
            <div className="h-80">{renderBoard(bucket.items, true)}</div>
          </details>)}
          {!items.length && <p className="px-6 text-sm text-muted-foreground">No cards match this view.</p>}
        </div> : <div className="min-h-0 flex-1">{renderBoard(items)}</div>}
    </div>
  );
}

function FilterSelect({
  value,
  onChange,
  placeholder,
  children,
}: {
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  children: React.ReactNode;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={placeholder} size="sm" className={cn("max-w-48", value !== ALL && "border-primary/50 bg-primary/5")}>
        <SelectValue placeholder={placeholder} />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{placeholder}</SelectItem>
        {children}
      </SelectContent>
    </Select>
  );
}
