import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Redirect,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiResponse,
  ApiTags,
  getSchemaPath,
} from '@nestjs/swagger';
import { SkipThrottle, Throttle } from '@nestjs/throttler';
import type { JwtPayload } from '../auth/auth.types';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import { Public } from '../auth/decorators/public.decorator';
import { ApiErrorEnvelope } from '../common/openapi/api-error-envelope.dto';
import { CreateVideoDto } from './dto/create-video.dto';
import { SignUploadPartsDto } from './dto/sign-upload-parts.dto';
import { VideoDto, VideoStatusDto } from './dto/video-response.dto';
import {
  CreatedVideoDto,
  SignedPartsDto,
  UploadProgressDto,
} from './dto/video-upload-response.dto';
import { VideosService } from './videos.service';

// The global limit of 10 requests per minute is meant for the auth routes. A
// 10 GB upload signs its parts in several calls and then polls the status.
@Throttle({ default: { limit: 120, ttl: 60000 } })
@ApiTags('videos')
@Controller('videos')
export class VideosController {
  constructor(private readonly videosService: VideosService) {}

  @Post()
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Start a video upload',
    description:
      "Registers the video as a draft in the user's channel and opens a multipart upload in the object storage. The file itself is sent to the storage, never to this API.",
  })
  @ApiResponse({
    status: 201,
    description: 'Draft created and upload opened',
    type: CreatedVideoDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed (includes size above 10 GiB)',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'The user has no channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async create(
    @CurrentUser() user: JwtPayload,
    @Body() dto: CreateVideoDto,
  ): Promise<CreatedVideoDto> {
    return this.videosService.startUpload(user.sub, dto);
  }

  @Get(':publicId/upload')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get upload progress',
    description:
      'Lists the parts already stored, so an interrupted upload can resume with the missing ones.',
  })
  @ApiResponse({
    status: 200,
    description: 'Upload progress',
    type: UploadProgressDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 403,
    description: 'The video belongs to another channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The upload was already completed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'The incomplete upload was discarded by the storage',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getUploadProgress(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<UploadProgressDto> {
    return this.videosService.getUploadProgress(user.sub, publicId);
  }

  @Post(':publicId/upload/parts')
  @HttpCode(HttpStatus.OK)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Sign upload parts',
    description:
      'Returns one presigned URL per requested part, valid for one hour. Each URL accepts a PUT with exactly `size_bytes` bytes.',
  })
  @ApiResponse({
    status: 200,
    description: 'Presigned URLs',
    type: SignedPartsDto,
  })
  @ApiResponse({
    status: 400,
    description: 'Validation failed or part number out of range',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 403,
    description: 'The video belongs to another channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'The upload was already completed',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async signUploadParts(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
    @Body() dto: SignUploadPartsDto,
  ): Promise<SignedPartsDto> {
    return this.videosService.signUploadParts(
      user.sub,
      publicId,
      dto.part_numbers,
    );
  }

  @Post(':publicId/upload/complete')
  @HttpCode(HttpStatus.ACCEPTED)
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Complete the upload',
    description:
      'Checks the stored parts, assembles the file and queues the processing. Safe to repeat.',
  })
  @ApiResponse({
    status: 202,
    description: 'Upload completed, processing queued',
    type: VideoStatusDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 403,
    description: 'The video belongs to another channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 409,
    description: 'There are parts missing',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 410,
    description: 'The incomplete upload was discarded by the storage',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async completeUpload(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoStatusDto> {
    return this.videosService.completeUpload(user.sub, publicId);
  }

  @Get(':publicId/status')
  @ApiBearerAuth('access-token')
  @ApiOperation({
    summary: 'Get processing status',
    description:
      'Returns the status of a video of the authenticated user, with the reason when the processing failed.',
  })
  @ApiResponse({
    status: 200,
    description: 'Current status',
    type: VideoStatusDto,
  })
  @ApiResponse({
    status: 401,
    description: 'Missing or invalid access token',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 403,
    description: 'The video belongs to another channel',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  @ApiResponse({
    status: 404,
    description: 'Video not found',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async getStatus(
    @CurrentUser() user: JwtPayload,
    @Param('publicId') publicId: string,
  ): Promise<VideoStatusDto> {
    return this.videosService.getStatus(user.sub, publicId);
  }

  @Public()
  @SkipThrottle()
  @Get(':publicId')
  @ApiOperation({
    summary: 'Get a video',
    description:
      'Returns the data of a video that finished processing. The address is unique and does not change.',
  })
  @ApiResponse({ status: 200, description: 'Video data', type: VideoDto })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async findOne(@Param('publicId') publicId: string): Promise<VideoDto> {
    return this.videosService.getReadyVideo(publicId);
  }

  @Public()
  @SkipThrottle()
  @Get(':publicId/stream')
  @Redirect()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Stream a video',
    description:
      'Redirects to a presigned URL of the object storage, which answers range requests with 206 Partial Content.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the video file' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async stream(@Param('publicId') publicId: string): Promise<{ url: string }> {
    return { url: await this.videosService.getStreamUrl(publicId) };
  }

  @Public()
  @SkipThrottle()
  @Get(':publicId/download')
  @Redirect()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Download a video',
    description:
      'Redirects to a presigned URL that delivers the original file as an attachment, with its original name.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the video file' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async download(
    @Param('publicId') publicId: string,
  ): Promise<{ url: string }> {
    return { url: await this.videosService.getDownloadUrl(publicId) };
  }

  @Public()
  @SkipThrottle()
  @Get(':publicId/thumbnail')
  @Redirect()
  @Header('Cache-Control', 'no-store')
  @ApiOperation({
    summary: 'Get the thumbnail of a video',
    description: 'Redirects to a presigned URL of the JPEG image.',
  })
  @ApiResponse({ status: 302, description: 'Redirect to the image' })
  @ApiResponse({
    status: 404,
    description: 'Video not found or not ready',
    schema: { $ref: getSchemaPath(ApiErrorEnvelope) },
  })
  async thumbnail(
    @Param('publicId') publicId: string,
  ): Promise<{ url: string }> {
    return { url: await this.videosService.getThumbnailUrl(publicId) };
  }
}
