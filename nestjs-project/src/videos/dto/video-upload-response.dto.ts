import { ApiProperty } from '@nestjs/swagger';
import { VideoStatus } from '../entities/video.entity';

export class UploadLayoutDto {
  @ApiProperty({ example: 67108864 })
  part_size_bytes: number;

  @ApiProperty({ example: 160 })
  total_parts: number;
}

export class CreatedVideoDto {
  @ApiProperty({ example: 'dQw4w9WgXcQ' })
  id: string;

  @ApiProperty({ example: 'My first video' })
  title: string;

  @ApiProperty({ enum: VideoStatus, example: VideoStatus.DRAFT })
  status: VideoStatus;

  @ApiProperty({ example: 'http://localhost:3000/videos/dQw4w9WgXcQ' })
  url: string;

  @ApiProperty({ type: UploadLayoutDto })
  upload: UploadLayoutDto;
}

export class UploadProgressDto extends UploadLayoutDto {
  @ApiProperty({ type: [Number], example: [1, 2, 3] })
  uploaded_parts: number[];
}

export class SignedPartDto {
  @ApiProperty({ example: 1 })
  part_number: number;

  @ApiProperty({
    example: 67108864,
    description: 'Exact length accepted by the URL',
  })
  size_bytes: number;

  @ApiProperty({ description: 'Presigned URL for a PUT with the part' })
  url: string;
}

export class SignedPartsDto {
  @ApiProperty({ type: [SignedPartDto] })
  parts: SignedPartDto[];

  @ApiProperty({ type: String, format: 'date-time' })
  expires_at: Date;
}
