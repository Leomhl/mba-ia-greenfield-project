import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { configModuleOptions } from './config/config-module.options';
import databaseConfig from './config/database.config';
import { buildTypeOrmOptions } from './database/typeorm-options';
import { VideoProcessingModule } from './video-processing/video-processing.module';

@Module({
  imports: [
    ConfigModule.forRoot(configModuleOptions),
    TypeOrmModule.forRootAsync({
      inject: [databaseConfig.KEY],
      useFactory: buildTypeOrmOptions,
    }),
    VideoProcessingModule,
  ],
})
export class WorkerModule {}
