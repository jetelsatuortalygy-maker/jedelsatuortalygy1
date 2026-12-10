import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createOrganizationManualSchema, createOrganizationSchema, submitPoaSchema } from '@jso/shared';
import { Auth, CurrentAuth } from '../../common/auth/auth.decorators';
import { Client } from '../../common/http/client';
import type { AuthContext } from '../../common/http/request-context';
import type { ClientInfo } from '../auth/auth.service';
import { OrganizationsService } from './organizations.service';

@ApiTags('organizations')
@Controller('api/v1/organizations')
@Auth()
export class OrganizationsController {
  constructor(private readonly orgs: OrganizationsService) {}

  @Post()
  add(@CurrentAuth() auth: AuthContext, @Body() body: unknown, @Client() client: ClientInfo) {
    // Manual mode (stage 14): name, role and document instead of the Smart Bridge check.
    if (this.orgs.manual)
      return this.orgs.addManual(auth.userId, createOrganizationManualSchema.parse(body), client.ip);
    const dto = createOrganizationSchema.parse(body);
    return this.orgs.add(auth.userId, dto.bin, client.ip, dto.bank ?? false);
  }

  @Post(':id/representatives')
  poa(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Client() client: ClientInfo) {
    const dto = submitPoaSchema.parse(body);
    return this.orgs.submitPoa(auth.userId, id, dto.poaFileId, dto.validUntil, client.ip);
  }
}
