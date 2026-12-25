import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ChannelsModule } from '../channels/channels.module';
import { QueueModule } from '../queue/queue.module';
import { StorageModule } from '../storage/storage.module';
import { UsersModule } from '../users/users.module';
import { Video } from '../videos/entities/video.entity';
import { FfmpegService } from './ffmpeg.service';
import { VideoProcessingProcessor } from './video-processing.processor';
import { VideoProcessingService } from './video-processing.service';

/** Consumer side of the queue. Imported only by `WorkerModule`. */
@Module({
  imports: [
    TypeOrmModule.forFeature([Video]),
    // TypeORM needs the entities related to Video: Channel and User
    UsersModule,
    ChannelsModule,
    StorageModule,
    QueueModule,
  ],
  providers: [FfmpegService, VideoProcessingService, VideoProcessingProcessor],
})
export class VideoProcessingModule {}
