import { Global, Module } from '@nestjs/common';
import { loadEnv, type Env } from './env';
import { loadDotenv } from './load-dotenv';

export const ENV = Symbol('ENV');

@Global()
@Module({
  providers: [{ provide: ENV, useFactory: (): Env => {
        loadDotenv();
        return loadEnv();
      }, }],
  exports: [ENV],
})
export class ConfigModule {}
