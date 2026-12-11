import { PRIORITY_LABELS, type WorkItemSummary } from "@mixedlane/shared";

export const groupOptions = {
  "": "None",
  epic: "Epic",
  milestone: "Milestone",
  assignee: "Assignee",
  priority: "Priority",
  creator: "Creator",
};

export function groupItems(items: WorkItemSummary[], tree: WorkItemSummary[], group: string) {
  if (!group) return [{ key: "", label: "", items }];
  const byId = new Map(tree.map((item) => [item.id, item]));
  const groups = new Map<string, { key: string; label: string; items: WorkItemSummary[] }>();
  for (const item of items) {
    let key = "";
    let label = "";
    if (group === "epic" || group === "milestone") {
      let parent: WorkItemSummary | undefined = item;
      while (parent && parent.type !== group) parent = parent.parentId ? byId.get(parent.parentId) : undefined;
      key = parent?.id ?? "";
      label = parent ? `${parent.key} · ${parent.title}` : `No ${group}`;
    } else if (group === "assignee") {
      key = item.assigneeId ?? item.assignee ?? "";
      label = item.assignee ?? "Unassigned";
    } else if (group === "priority") {
      key = item.priority;
      label = PRIORITY_LABELS[item.priority];
    } else if (group === "creator") {
      key = item.createdByAgentId ?? "";
      label = item.createdByAgentId ? item.creatorAgentName ?? "Agent" : "Other creators";
    }
    const bucket = groups.get(key) ?? { key, label, items: [] };
    bucket.items.push(item);
    groups.set(key, bucket);
  }
  return [...groups.values()].sort((a, b) => a.label.localeCompare(b.label));
}
