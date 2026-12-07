import { Controller, Get, Param, Query } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { langSchema } from '@jso/shared';
import { LEGAL_TYPES, LegalService } from './legal.service';
import { SettingsService } from '../../common/settings/settings.service';

const langQuery = z.object({ lang: langSchema.default('ru') });

@ApiTags('legal')
@Controller('api/v1')
export class LegalController {
  constructor(
    private readonly legal: LegalService,
    private readonly settings: SettingsService,
  ) {}

  @Get('legal')
  list(@Query() q: unknown) {
    return this.legal.listCurrent(langQuery.parse(q).lang);
  }

  @Get('legal/:type')
  one(@Param('type') type: string, @Query() q: unknown) {
    const t = z.enum(LEGAL_TYPES).parse(type);
    return this.legal.current(t, langQuery.parse(q).lang);
  }

  /** Operator requisites (ТОО, БИН, address, support contacts) — placeholders until the ТОО is registered. */
  @Get('operator')
  operator() {
    return this.legal.operatorPublic();
  }

  /** Public rules page data: percentages and deadlines always come from platform_settings. */
  @Get('rules')
  async rules() {
    const [pricing, deadlines, fee, auction] = await Promise.all([
      this.settings.get('pricing'),
      this.settings.get('deadlines'),
      this.settings.get('listingFee'),
      this.settings.get('auction'),
    ]);
    const listingFee = { enabled: fee.enabled, defaultTenge: fee.defaultTenge, byCategory: fee.byCategory };
    // The descent and the quorum for new lots (each published auction keeps its own values, shown on its page).
    return { pricing, deadlines, buyerFeeBp: 0, listingFee, auction };
  }
}
