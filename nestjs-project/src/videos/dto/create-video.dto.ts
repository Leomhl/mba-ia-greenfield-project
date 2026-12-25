import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  MAX_VIDEO_SIZE_BYTES,
  TITLE_MAX_LENGTH,
  VIDEO_CONTENT_TYPES,
} from '../videos.constants';

/** At least one visible character and no control characters. */
const PRINTABLE_TEXT = /^(?=.*\S)[^\p{Cc}]+$/u;

export class CreateVideoDto {
  @ApiProperty({
    description: 'Original file name, used in the download',
    example: 'My trip.mp4',
    maxLength: 255,
  })
  @IsString()
  @MaxLength(255)
  @Matches(PRINTABLE_TEXT)
  filename: string;

  @ApiProperty({ enum: VIDEO_CONTENT_TYPES, example: 'video/mp4' })
  @IsIn(VIDEO_CONTENT_TYPES)
  content_type: string;

  @ApiProperty({
    type: 'integer',
    format: 'int64',
    description: 'Exact size of the file, up to 10 GiB',
    example: 104857600,
    minimum: 1,
    maximum: MAX_VIDEO_SIZE_BYTES,
  })
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  size_bytes: number;

  @ApiPropertyOptional({
    description: 'Defaults to the file name without its extension',
    example: 'My first video',
    maxLength: TITLE_MAX_LENGTH,
  })
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX_LENGTH)
  @Matches(PRINTABLE_TEXT)
  title?: string;
}
