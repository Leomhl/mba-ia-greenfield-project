import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsInt,
  Min,
} from 'class-validator';
import { MAX_PARTS_PER_SIGN_REQUEST } from '../videos.constants';

export class SignUploadPartsDto {
  @ApiProperty({
    type: [Number],
    description: 'Numbers of the parts to send, starting at 1',
    example: [1, 2, 3],
    minItems: 1,
    maxItems: MAX_PARTS_PER_SIGN_REQUEST,
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PARTS_PER_SIGN_REQUEST)
  @ArrayUnique()
  @IsInt({ each: true })
  @Min(1, { each: true })
  part_numbers: number[];
}
