import { formatDistanceToNow } from "date-fns";
import { Bot } from "lucide-react";
import type { WorkItemSummary } from "@mixedlane/shared";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

export function AgentBadge({ item }: { item: WorkItemSummary }) {
  if (!item.createdByAgentId) return null;
  return <span className="inline-flex items-center gap-1 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
    <Bot className="size-3.5" />{item.creatorAgentName ? `Agent · ${item.creatorAgentName}` : "Agent created"}
  </span>;
}

export function UpdatedTime({ value }: { value: string }) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  const absolute = date.toLocaleString();
  return <Tooltip>
    <TooltipTrigger asChild>
      <time dateTime={value} tabIndex={0} aria-label={`Updated ${absolute}`} className="text-xs text-muted-foreground" onClick={(event) => { event.preventDefault(); event.stopPropagation(); event.currentTarget.focus(); }}>
        Updated {formatDistanceToNow(date, { addSuffix: true })}
      </time>
    </TooltipTrigger>
    <TooltipContent>{absolute}</TooltipContent>
  </Tooltip>;
}
