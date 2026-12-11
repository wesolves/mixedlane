import { Controller, Get, Inject, Param, ParseUUIDPipe, Patch, Post } from "@nestjs/common";
import { and, asc, eq, inArray, notInArray } from "drizzle-orm";
import { z } from "zod";
import { boardTypes, type SprintInput } from "@mixedlane/shared";
import { Ctx, type RequestContext } from "../../core/context";
import { DB, type Db, type Executor } from "../../core/database/database";
import { projects, sprints, workItems } from "../../core/database/schema";
import { EventBus } from "../../core/events";
import { AppError, notFound } from "../../core/http";
import { ZBody } from "../../core/zod-body";
import { AccessService } from "../access/access.service";

const date = z.string().date();
const sprintInput = z.object({ name: z.string().trim().min(1).max(120), goal: z.string().trim().max(2000), startDate: date, endDate: date })
  .refine((value) => value.startDate <= value.endDate, { message: "End date must be on or after the start date" });
const nextSprint = z.object({ destinationId: z.string().uuid().nullable() });
const assignment = z.object({ sprintId: z.string().uuid().nullable() });

@Controller("projects/:project/sprints")
export class SprintsController {
  constructor(@Inject(DB) private readonly db: Db, private readonly access: AccessService, private readonly events: EventBus) {}

  private find(executor: Executor, projectId: string, id: string) {
    return executor.select().from(sprints).where(and(eq(sprints.projectId, projectId), eq(sprints.id, id))).then(([row]) => {
      if (!row) throw notFound("Sprint");
      return row;
    });
  }

  private notify(ctx: RequestContext, projectId: string) {
    this.events.emit("project", { orgId: ctx.orgId, projectId, action: "updated", actor: ctx.actor });
  }

  @Get()
  async list(@Ctx() ctx: RequestContext, @Param("project") ref: string) {
    const { project } = await this.access.project(ctx, ref, "project.read");
    return this.db.select().from(sprints).where(eq(sprints.projectId, project.id)).orderBy(asc(sprints.startDate), asc(sprints.id));
  }

  @Post()
  async create(@Ctx() ctx: RequestContext, @Param("project") ref: string, @ZBody(sprintInput) body: SprintInput) {
    const { project } = await this.access.project(ctx, ref, "project.admin");
    const [created] = await this.db.insert(sprints).values({ ...body, projectId: project.id }).returning();
    this.notify(ctx, project.id);
    return created;
  }

  @Patch(":id")
  async edit(@Ctx() ctx: RequestContext, @Param("project") ref: string, @Param("id", ParseUUIDPipe) id: string, @ZBody(sprintInput) body: SprintInput) {
    const { project } = await this.access.project(ctx, ref, "project.admin");
    const [updated] = await this.db.update(sprints).set(body)
      .where(and(eq(sprints.id, id), eq(sprints.projectId, project.id), inArray(sprints.state, ["planned", "active"]))).returning();
    if (!updated) throw new AppError(409, "This sprint is closed or no longer available");
    this.notify(ctx, project.id);
    return updated;
  }

  @Post(":id/start")
  async start(@Ctx() ctx: RequestContext, @Param("project") ref: string, @Param("id", ParseUUIDPipe) id: string) {
    const { project } = await this.access.project(ctx, ref, "project.admin");
    const updated = await this.db.transaction(async (tx) => {
      await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, project.id)).for("update");
      const sprint = await this.find(tx, project.id, id);
      if (sprint.state === "active") return sprint;
      if (sprint.state !== "planned") throw new AppError(409, "Only planned sprints can be started");
      const [active] = await tx.select({ id: sprints.id }).from(sprints).where(and(eq(sprints.projectId, project.id), eq(sprints.state, "active")));
      if (active) throw new AppError(409, "Close the active sprint first");
      const [row] = await tx.update(sprints).set({ state: "active" }).where(eq(sprints.id, id)).returning();
      return row;
    });
    this.notify(ctx, project.id);
    return updated;
  }

  @Post(":id/close")
  async close(@Ctx() ctx: RequestContext, @Param("project") ref: string, @Param("id", ParseUUIDPipe) id: string, @ZBody(nextSprint) body: { destinationId: string | null }) {
    const { project } = await this.access.project(ctx, ref, "project.admin");
    const updated = await this.db.transaction(async (tx) => {
      const [current] = await tx.select().from(projects).where(eq(projects.id, project.id)).for("update");
      if (!current) throw notFound("Project");
      const sprint = await this.find(tx, project.id, id);
      if (sprint.state === "closed") return sprint;
      if (sprint.state !== "active") throw new AppError(409, "Only the active sprint can be closed");
      if (body.destinationId && (await this.find(tx, project.id, body.destinationId)).state !== "planned") {
        throw new AppError(409, "Choose a planned sprint or Backlog");
      }
      const done = current.statuses.filter((status) => status.category === "done").map((status) => status.id);
      await tx.update(workItems).set({ sprintId: body.destinationId, updatedAt: new Date() })
        .where(and(eq(workItems.sprintId, id), eq(workItems.projectId, project.id), done.length ? notInArray(workItems.status, done) : undefined));
      const [row] = await tx.update(sprints).set({ state: "closed" }).where(eq(sprints.id, id)).returning();
      return row;
    });
    this.notify(ctx, project.id);
    return updated;
  }

  @Patch("items/:itemId")
  async assign(@Ctx() ctx: RequestContext, @Param("project") ref: string, @Param("itemId", ParseUUIDPipe) id: string, @ZBody(assignment) body: { sprintId: string | null }) {
    const { project } = await this.access.project(ctx, ref, "project.read");
    await this.access.item(ctx, id, "item.update");
    const updated = await this.db.transaction(async (tx) => {
      await tx.select({ id: projects.id }).from(projects).where(eq(projects.id, project.id)).for("update");
      const [item] = await tx.select().from(workItems).where(and(eq(workItems.id, id), eq(workItems.projectId, project.id))).for("update");
      if (!item) throw notFound("Work item");
      if (!boardTypes(project.itemTypes).includes(item.type)) throw new AppError(400, "This ticket type cannot be assigned to sprints");
      if (item.sprintId === body.sprintId) return item;
      if (body.sprintId && (await this.find(tx, project.id, body.sprintId)).state === "closed") throw new AppError(409, "This sprint is closed");
      const [row] = await tx.update(workItems).set({ sprintId: body.sprintId, updatedAt: new Date() }).where(eq(workItems.id, id)).returning();
      return row;
    });
    this.events.emit("item", { orgId: ctx.orgId, action: "updated", item: updated, actor: ctx.actor });
    return { sprintId: updated.sprintId };
  }
}
