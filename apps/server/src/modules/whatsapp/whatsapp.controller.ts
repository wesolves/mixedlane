import { Body, Controller, Delete, Get, Header, Headers, HttpCode, Module, Param, Post, Put, Req } from "@nestjs/common";
import { ApiBearerAuth, ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { z } from "zod";
import { aiModelListSchema, evolutionSettingsSchema, itemCreateSchema, whatsappSettingsSchema, type AiModelListInput, type EvolutionSettingsInput, type ItemCreate, type WhatsappSettingsInput } from "@mixedlane/shared";
import { Ctx, Public, type RequestContext } from "../../core/context";
import { ZodPipe } from "../../core/http";
import { requireOrg } from "../access/access.service";
import { WorkModule } from "../work/work.module";
import { WhatsappService } from "./whatsapp.service";
import { EvolutionService } from "./evolution.service";

const accountSchema = z.object({ name: z.string().regex(/^[a-zA-Z0-9-]{3,25}$/) });
const contactSchema = z.object({ phone: z.string().regex(/^\+?\d{6,20}$/).transform((s) => s.replace(/^\+/, "")), userId: z.string().uuid() });
const reviewSchema = z.object({ action: z.enum(["approve", "cancel", "retry"]) });
const uuid = new ZodPipe(z.string().uuid());

@ApiTags("WhatsApp")
@ApiBearerAuth()
@Controller("whatsapp")
export class WhatsappController {
  constructor(private readonly wa: WhatsappService) {}
  @Get("settings")
  settings(@Ctx() ctx: RequestContext) { requireOrg(ctx, "integration.manage"); return this.wa.settings(ctx.orgId); }
  @Put("settings")
  save(@Ctx() ctx: RequestContext, @Body(new ZodPipe(whatsappSettingsSchema)) body: WhatsappSettingsInput) { return this.wa.save(ctx, body); }
  @Post("settings/models")
  @HttpCode(200)
  @Header("Cache-Control", "no-store")
  models(@Ctx() ctx: RequestContext, @Body(new ZodPipe(aiModelListSchema)) body: AiModelListInput) { return this.wa.models(ctx, body); }
  @Get("sessions")
  sessions(@Ctx() ctx: RequestContext) { return this.wa.listSessions(ctx); }
  @Post("sessions")
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(accountSchema)) body: { name: string }) { return this.wa.createSession(ctx, body.name); }
  @Get("available-sessions")
  available(@Ctx() ctx: RequestContext) { return this.wa.availableSessions(ctx); }
  @Post("sessions/:id/link")
  link(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string) { return this.wa.linkSession(ctx, id); }
  @Post("sessions/:id/start")
  start(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string) { return this.wa.startSession(ctx, id); }
  @Get("sessions/:id/qr")
  qr(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string) { return this.wa.qr(ctx, id); }
  @Delete("sessions/:id")
  remove(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string) { return this.wa.removeSession(ctx, id); }
  @Get("contacts")
  contacts(@Ctx() ctx: RequestContext) { return this.wa.listContacts(ctx); }
  @Put("contacts")
  contact(@Ctx() ctx: RequestContext, @Body(new ZodPipe(contactSchema)) body: z.infer<typeof contactSchema>) { return this.wa.saveContact(ctx, body.phone, body.userId); }
  @Delete("contacts/:id")
  removeContact(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string) { return this.wa.deleteContact(ctx, id); }
  @Get("drafts")
  drafts(@Ctx() ctx: RequestContext) { return this.wa.listDrafts(ctx); }
  @Post("drafts/:id/review")
  review(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string, @Body(new ZodPipe(reviewSchema)) body: z.infer<typeof reviewSchema>) { return this.wa.review(ctx, id, body.action); }
  @Post("drafts/:id/create-ticket")
  createTicket(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string, @Body(new ZodPipe(itemCreateSchema)) body: ItemCreate) { return this.wa.createTicket(ctx, id, body); }
  @Public()
  @Post("webhook/:orgId/:sessionId")
  @HttpCode(202)
  webhook(@Param("orgId", uuid) orgId: string, @Param("sessionId", uuid) sessionId: string, @Req() req: Request & { rawBody?: Buffer }, @Headers("x-openwa-signature") signature?: string) {
    return this.wa.receive(orgId, sessionId, req.rawBody?.toString("utf8") ?? "", signature);
  }
}

const linkedInstance = new ZodPipe(z.object({ name: z.string().regex(/^[a-zA-Z0-9_.-]{1,120}$/).refine((name) => name !== "." && name !== "..") }));

@ApiTags("WhatsApp Evolution API")
@ApiBearerAuth()
@Controller("whatsapp/evolution")
export class WhatsappEvolutionController {
  constructor(private readonly evolution: EvolutionService, private readonly wa: WhatsappService) {}

  @Get("settings")
  settings(@Ctx() ctx: RequestContext) { return this.evolution.settings(ctx); }

  @Put("settings")
  save(@Ctx() ctx: RequestContext, @Body(new ZodPipe(evolutionSettingsSchema)) body: EvolutionSettingsInput) { return this.evolution.save(ctx, body); }

  @Post("test")
  @HttpCode(200)
  test(@Ctx() ctx: RequestContext, @Body(new ZodPipe(evolutionSettingsSchema)) body: EvolutionSettingsInput) { return this.evolution.test(ctx, body); }

  @Get("accounts")
  accounts(@Ctx() ctx: RequestContext) { return this.evolution.list(ctx); }

  @Get("available")
  available(@Ctx() ctx: RequestContext) { return this.evolution.available(ctx); }

  @Post("accounts")
  create(@Ctx() ctx: RequestContext, @Body(new ZodPipe(accountSchema)) body: { name: string }) { return this.evolution.add(ctx, body.name, true); }

  @Post("link")
  link(@Ctx() ctx: RequestContext, @Body(linkedInstance) body: { name: string }) { return this.evolution.add(ctx, body.name, false); }

  @Post("accounts/:id/start")
  start(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string) { return this.evolution.start(ctx, id); }

  @Get("accounts/:id/qr")
  @Header("Cache-Control", "no-store")
  qr(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string) { return this.evolution.qr(ctx, id); }

  @Delete("accounts/:id")
  remove(@Ctx() ctx: RequestContext, @Param("id", uuid) id: string) { return this.evolution.remove(ctx, id); }

  @Public()
  @Post("webhook/:orgId/:id")
  @HttpCode(202)
  webhook(@Param("orgId", uuid) orgId: string, @Param("id", uuid) id: string, @Body() body: unknown, @Headers("x-mixedlane-evolution-secret") secret?: string) {
    return this.wa.receiveEvolution(orgId, id, body, secret);
  }
}

@Module({ imports: [WorkModule], controllers: [WhatsappController, WhatsappEvolutionController], providers: [WhatsappService, EvolutionService], exports: [WhatsappService] })
export class WhatsappModule {}
