import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../entities/video.entity';

export class VideoStatusDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  id: string;

  @ApiProperty({ example: 'My first video' })
  title: string;

  @ApiProperty({ example: 'http://localhost:3000/videos/dQw4w9WgXcQ' })
  url: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.PROCESSING })
  status: VideoStatus;

  @ApiProperty({ type: String, nullable: true, example: null })
  error_reason: string | null;

  @ApiProperty({ type: String, format: 'date-time' })
  updated_at: Date;
}

export class VideoMetadataDto {
  @ApiProperty({ example: 'mov,mp4,m4a,3gp,3g2,mj2' })
  container: string;

  @ApiProperty({ example: 'h264' })
  video_codec: string;

  @ApiProperty({ type: String, nullable: true, example: 'aac' })
  audio_codec: string | null;

  @ApiProperty({ type: Number, nullable: true, example: 29.97 })
  frame_rate: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 4500000 })
  bit_rate: number | null;
}

export class VideoChannelDto {
  @ApiProperty({ example: 'jane' })
  name: string;

  @ApiProperty({ example: 'jane' })
  nickname: string;
}

export class VideoDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  id: string;

  @ApiProperty({ example: 'My first video' })
  title: string;

  @ApiProperty({ example: 'http://localhost:3000/videos/dQw4w9WgXcQ' })
  url: string;

  @ApiProperty({ type: Number, nullable: true, example: 63.5 })
  duration_seconds: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1920 })
  width: number | null;

  @ApiProperty({ type: Number, nullable: true, example: 1080 })
  height: number | null;

  @ApiProperty({ example: 10737418240 })
  size_bytes: number;

  @ApiProperty({ example: 'video/mp4' })
  content_type: string;

  @ApiProperty({ type: VideoMetadataDto, nullable: true })
  metadata: VideoMetadataDto | null;

  @ApiProperty({ example: 'http://localhost:3000/videos/dQw4w9WgXcQ/stream' })
  stream_url: string;

  @ApiProperty({
    example: 'http://localhost:3000/videos/dQw4w9WgXcQ/download',
  })
  download_url: string;

  @ApiProperty({
    example: 'http://localhost:3000/videos/dQw4w9WgXcQ/thumbnail',
  })
  thumbnail_url: string;

  @ApiProperty({ type: VideoChannelDto })
  channel: VideoChannelDto;

  @ApiProperty({ type: String, format: 'date-time' })
  created_at: Date;
}
