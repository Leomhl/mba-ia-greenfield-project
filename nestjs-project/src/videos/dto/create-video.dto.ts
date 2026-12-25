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
  /** Original file name, used in the download. */
  @IsString()
  @MaxLength(255)
  @Matches(PRINTABLE_TEXT)
  filename: string;

  /** MIME type of the file. */
  @IsIn(VIDEO_CONTENT_TYPES)
  content_type: string;

  /** Exact size of the file, up to 10 GiB. */
  @IsInt()
  @Min(1)
  @Max(MAX_VIDEO_SIZE_BYTES)
  size_bytes: number;

  /** Defaults to the file name without its extension. */
  @IsOptional()
  @IsString()
  @MaxLength(TITLE_MAX_LENGTH)
  @Matches(PRINTABLE_TEXT)
  title?: string;
}
