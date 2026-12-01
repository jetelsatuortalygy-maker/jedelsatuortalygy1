import { Body, Controller, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { createOrganizationSchema, submitPoaSchema } from '@jso/shared';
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
    return this.orgs.add(auth.userId, createOrganizationSchema.parse(body).bin, client.ip);
  }

  @Post(':id/representatives')
  poa(@CurrentAuth() auth: AuthContext, @Param('id', ParseUUIDPipe) id: string, @Body() body: unknown, @Client() client: ClientInfo) {
    const dto = submitPoaSchema.parse(body);
    return this.orgs.submitPoa(auth.userId, id, dto.poaFileId, dto.validUntil, client.ip);
  }
}
