import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import {
  attachFileSchema,
  catalogQuerySchema,
  lotPageQuerySchema,
  createLotSchema,
  publishLotSchema,
  reasonSchema,
  translationsSchema,
  updateLotSchema,
  withdrawLotSchema,
  adminSaleBasisSchema,
  moderationQueueQuerySchema,
  ASSET_CATEGORIES,
  LOT_STATUSES,
} from '@jso/shared';
import { AdminAuth, Auth, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AuthContext } from '../../common/http/request-context';
import { Client } from '../../common/http/client';
import type { ClientInfo } from '../auth/auth.service';
import { LotsService } from './lots.service';
import { LotsAdminService } from './lots-admin.service';
import { CatalogService } from './catalog.service';

@ApiTags('catalog')
@Controller('api/v1/lots')
export class CatalogController {
  constructor(private readonly catalog: CatalogService) {}

  /** Public catalog (guests too): category, city, price, auction status and the category's attribute filters. */
  @Get()
  list(@Query() q: unknown) {
    return this.catalog.list(catalogQuerySchema.parse(q));
  }

  /** Lot counts by category for the catalog tabs (same city, price and status filters as the list). */
  @Get('categories')
  categories(@Query() q: unknown) {
    return this.catalog.categories(catalogQuerySchema.parse(q));
  }

  @Get(':id')
  card(@Param('id', ParseUUIDPipe) id: string, @Query() q: unknown) {
    return this.catalog.card(id, lotPageQuerySchema.parse(q).lang);
  }
}

@ApiTags('seller')
@Controller('api/v1/seller/lots')
@Auth({ notFrozen: true })
export class SellerLotsController {
  constructor(private readonly lots: LotsService) {}

  @Get()
  list(@CurrentAuth() a: AuthContext) {
    return this.lots.list(a.userId);
  }

  @Post()
  create(@CurrentAuth() a: AuthContext, @Body() body: unknown, @Client() c: ClientInfo) {
    return this.lots.create(a.userId, a.actingSubject, createLotSchema.parse(body), c.ip);
  }

  @Get(':id')
  get(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.lots.view(a.userId, id);
  }

  @Patch(':id')
  update(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    return this.lots.update(a.userId, a.actingSubject, id, updateLotSchema.parse(body), c.ip);
  }

  @Post(':id/files')
  attach(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    return this.lots.attachFile(a.userId, id, attachFileSchema.parse(body), c.ip);
  }

  @Delete(':id/files/:fileId')
  detach(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Param('fileId', ParseUUIDPipe) fileId: string,
    @Client() c: ClientInfo,
  ) {
    return this.lots.detachFile(a.userId, id, fileId, c.ip);
  }

  @Post(':id/submit')
  @HttpCode(200)
  submit(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Client() c: ClientInfo) {
    return this.lots.submit(a.userId, a.actingSubject, id, c.ip);
  }

  @Post(':id/withdraw-request')
  @HttpCode(200)
  withdraw(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    return this.lots.requestWithdraw(a.userId, id, reasonSchema.parse(body).reason, c.ip);
  }
}

/** The seller's cabinet on behalf of an organization (stage 12): the portfolio summary of «Мои лоты». */
@ApiTags('seller')
@Controller('api/v1/me/seller')
@Auth()
export class SellerPortfolioController {
  constructor(private readonly lots: LotsService) {}

  /** Only while acting for an organization (a bank sees it on the site); a person gets ORG_NOT_MEMBER (403). */
  @Get('portfolio')
  portfolio(@CurrentAuth() a: AuthContext) {
    return this.lots.portfolio(a.userId, a.actingSubject);
  }
}

@ApiTags('admin')
@Controller('api/v1/admin')
@AdminAuth()
export class AdminLotsController {
  constructor(private readonly lots: LotsAdminService) {}

  @Get('moderation')
  queue(@Query() q: unknown) {
    return this.lots.queue(moderationQueueQuerySchema.parse(q));
  }

  @Get('lots')
  list(@Query() q: unknown) {
    return this.lots.list(
      z
        .object({
          status: z.enum(LOT_STATUSES).optional(),
          city: z.string().trim().max(80).optional(),
          category: z.enum(ASSET_CATEGORIES).optional(),
          bankOnly: moderationQueueQuerySchema.shape.bankOnly,
        })
        .parse(q),
    );
  }

  @Get('lots/:id')
  get(@CurrentAuth() a: AuthContext, @Param('id', ParseUUIDPipe) id: string) {
    return this.lots.view(a.userId, id);
  }

  @Put('lots/:id/checklist')
  checklist(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    return this.lots.setChecklist(
      a.userId,
      id,
      z.object({ items: z.record(z.boolean()) }).parse(body).items,
      c.ip,
    );
  }

  /** The basis of the sale of a lot in moderation or published (guide stage 12 §8); a published card gets a new version. */
  @Put('lots/:id/sale-basis')
  saleBasis(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    const dto = adminSaleBasisSchema.parse(body);
    return this.lots.setSaleBasis(a.userId, id, dto.saleBasis, dto.reason, c.ip);
  }

  @Put('lots/:id/translations')
  translations(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    return this.lots.setTranslations(a.userId, id, translationsSchema.parse(body), c.ip);
  }

  @Post('lots/:id/needs-changes')
  @HttpCode(200)
  needsChanges(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    return this.lots.needsChanges(a.userId, id, reasonSchema.parse(body).reason, c.ip);
  }

  @Post('lots/:id/reject')
  @HttpCode(200)
  reject(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    return this.lots.reject(a.userId, id, reasonSchema.parse(body).reason, c.ip);
  }

  @Post('lots/:id/publish')
  @HttpCode(200)
  publish(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    return this.lots.publish(a.userId, id, publishLotSchema.parse(body), c.ip);
  }

  @Post('lots/:id/withdraw')
  @HttpCode(200)
  withdraw(
    @CurrentAuth() a: AuthContext,
    @Param('id', ParseUUIDPipe) id: string,
    @Body() body: unknown,
    @Client() c: ClientInfo,
  ) {
    const dto = withdrawLotSchema.parse(body);
    return this.lots.withdraw(a.userId, id, dto.reason, c.ip, dto.refundListingFee);
  }

  @Get('calendar')
  calendar(@Query() q: unknown) {
    const { from, to, category } = z
      .object({ from: z.coerce.date(), to: z.coerce.date(), category: z.enum(ASSET_CATEGORIES).optional() })
      .refine((v) => v.to > v.from && v.to.getTime() - v.from.getTime() <= 92 * 86_400_000)
      .parse(q);
    return this.lots.calendar(from, to, category);
  }
}
