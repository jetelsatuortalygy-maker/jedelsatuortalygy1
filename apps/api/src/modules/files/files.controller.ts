/// <reference types="multer" />
import { Body, Controller, Get, Param, Post, Query, Req, Res, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { z } from 'zod';
import { AdminAuth, Auth, CurrentAuth } from '../../common/auth/auth.decorators';
import type { AppRequest, AuthContext } from '../../common/http/request-context';
import { DomainError } from '../../common/errors/domain-error';
import { LocalStorage } from '../../providers/storage/storage.local';
import { ADMIN_FILE_KINDS, FILE_KINDS, FilesService } from './files.service';
import { MAX_FILE_BYTES } from './file-type';

@ApiTags('files')
@Controller('api/v1/files')
export class FilesController {
  constructor(private readonly files: FilesService) {}

  /** Multipart upload (field `file`), kind in the form. Server checks size and real type (docs/02 «Файлы»). */
  @Post()
  @Auth()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES + 1 } }))
  upload(@CurrentAuth() auth: AuthContext, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown) {
    const { kind } = z.object({ kind: z.enum(FILE_KINDS) }).parse(body);
    if (!file) throw new DomainError('VALIDATION_FAILED', 400, { field: 'file' });
    return this.files.upload(auth.userId, kind, file);
  }

  /** Signed URL for 5 minutes after an access check (owner, parties, admins). */
  @Get(':id/url')
  url(@Param('id') id: string, @Req() req: AppRequest, @Query('preview') preview?: string) {
    z.string().uuid().parse(id);
    return this.files.url(id, req.auth?.userId, false, preview === '1');
  }

  /** Content for local storage signed URLs (S3 serves presigned URLs directly). */
  @Get(':id/content')
  async content(@Param('id') id: string, @Query('exp') exp: string, @Query('sig') sig: string, @Res() res: Response) {
    const storage = this.files.storageProvider;
    if (!(storage instanceof LocalStorage) || !storage.verify(id, Number(exp), sig ?? '')) throw new DomainError('NOT_FOUND', 404);
    const f = await this.files.content(id);
    res.setHeader('Content-Type', f.mime);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`);
    res.send(f.body);
  }
}

/** Admins open any file (power of attorney, lot documents) — the access itself is audited by the admin session. */
@ApiTags('admin')
@Controller('api/v1/admin/files')
export class AdminFilesController {
  constructor(private readonly files: FilesService) {}

  @Get(':id/url')
  @AdminAuth()
  url(@CurrentAuth() auth: AuthContext, @Param('id') id: string, @Query('preview') preview?: string) {
    z.string().uuid().parse(id);
    return this.files.url(id, auth.userId, true, preview === '1');
  }

  /** Stage 15: the bank's confirmation of a payout sent by hand (private, read by admins). */
  @Post()
  @AdminAuth()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE_BYTES + 1 } }))
  upload(@CurrentAuth() auth: AuthContext, @UploadedFile() file: Express.Multer.File | undefined, @Body() body: unknown) {
    const { kind } = z.object({ kind: z.enum(ADMIN_FILE_KINDS) }).parse(body);
    if (!file) throw new DomainError('VALIDATION_FAILED', 400, { field: 'file' });
    return this.files.upload(auth.userId, kind, file);
  }
}
