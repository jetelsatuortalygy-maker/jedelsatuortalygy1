import { Global, Module } from '@nestjs/common';
import { AdminFilesController, FilesController } from './files.controller';
import { FilesService } from './files.service';

@Global()
@Module({ controllers: [FilesController, AdminFilesController], providers: [FilesService], exports: [FilesService] })
export class FilesModule {}
