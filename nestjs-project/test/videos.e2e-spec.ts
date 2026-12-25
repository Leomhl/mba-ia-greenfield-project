import { randomBytes } from 'node:crypto';
import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication } from '@nestjs/common';
import { ThrottlerStorage, ThrottlerStorageService } from '@nestjs/throttler';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource, Repository } from 'typeorm';
import { Channel } from '../src/channels/entities/channel.entity';
import { VIDEO_PROCESSING_QUEUE } from '../src/queue/queue.constants';
import { StorageService } from '../src/storage/storage.service';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { createE2eApp, registerAndLogin } from './e2e-app';
import { requestPresignedUrl } from '../src/test/request-presigned-url';
import { createVideo } from '../src/test/video-factory';
import { Video, VideoStatus } from '../src/videos/entities/video.entity';

const PART_SIZE = 5 * 1024 ** 2;
const TEN_GIB = 10737418240;

describe('Videos (e2e)', () => {
  let app: INestApplication<App>;
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let queue: Queue;
  let storage: StorageService;
  let throttlerStorage: ThrottlerStorageService;
  let token: string;

  beforeAll(async () => {
    app = await createE2eApp();
    dataSource = app.get(DataSource);
    videoRepository = dataSource.getRepository(Video);
    queue = app.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    storage = app.get(StorageService);
    throttlerStorage = app.get<ThrottlerStorageService>(ThrottlerStorage);
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    await queue.obliterate({ force: true });
    throttlerStorage.storage.clear();
    token = await registerAndLogin(app, 'owner@example.com');
  });

  afterAll(async () => {
    await queue.obliterate({ force: true });
    await app.close();
  });

  const post = (path: string, body: object = {}, accessToken = token) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${accessToken}`)
      .send(body);

  const get = (path: string, accessToken = token) =>
    request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${accessToken}`);

  const validBody = {
    filename: 'My trip.mp4',
    content_type: 'video/mp4',
    size_bytes: PART_SIZE + 100,
  };

  async function startUpload(): Promise<string> {
    const res = await post('/videos', validBody).expect(201);
    return res.body.id as string;
  }

  async function sendAllParts(id: string): Promise<Buffer> {
    const content = randomBytes(validBody.size_bytes);
    const res = await post(`/videos/${id}/upload/parts`, {
      part_numbers: [1, 2],
    }).expect(200);
    for (const part of res.body.parts) {
      const start = (part.part_number - 1) * PART_SIZE;
      const stored = await requestPresignedUrl(part.url, {
        method: 'PUT',
        body: content.subarray(start, start + part.size_bytes),
      });
      expect(stored.status).toBe(200);
    }
    return content;
  }

  async function createVideoInOwnChannel(
    overrides: Partial<Video>,
  ): Promise<Video> {
    const channel = await dataSource.getRepository(Channel).findOneByOrFail({});
    return createVideo(dataSource, channel.id, overrides);
  }

  describe('POST /videos', () => {
    it('returns 201 with a unique URL and the part layout, and saves a draft', async () => {
      const res = await post('/videos', validBody).expect(201);

      expect(res.body).toEqual({
        id: expect.stringMatching(/^[\w-]{11}$/),
        title: 'My trip',
        status: 'draft',
        url: expect.stringMatching(new RegExp(`/videos/${res.body.id}$`)),
        upload: { part_size_bytes: PART_SIZE, total_parts: 2 },
      });
      const video = await videoRepository.findOneByOrFail({
        public_id: res.body.id,
      });
      expect(video.status).toBe(VideoStatus.DRAFT);
    });

    it('accepts exactly 10 GiB', async () => {
      const res = await post('/videos', {
        ...validBody,
        size_bytes: TEN_GIB,
      }).expect(201);

      expect(res.body.upload.total_parts).toBe(2048);
    });

    it.each([
      ['one byte above 10 GiB', { size_bytes: TEN_GIB + 1 }],
      ['an empty file', { size_bytes: 0 }],
      ['a fractional size', { size_bytes: 10.5 }],
      ['a type that is not video', { content_type: 'application/pdf' }],
      ['a blank title', { title: '   ' }],
      ['a file name with a line break', { filename: 'a\r\nb.mp4' }],
      ['an unknown field', { status: 'ready' }],
    ])('returns 400 for %s and saves nothing', async (_, change) => {
      const res = await post('/videos', { ...validBody, ...change }).expect(
        400,
      );

      expect(res.body.error).toBe('VALIDATION_ERROR');
      expect(await videoRepository.count()).toBe(0);
    });

    it('returns 401 without a token', async () => {
      await request(app.getHttpServer())
        .post('/videos')
        .send(validBody)
        .expect(401);
    });
  });

  describe('upload', () => {
    it('goes from draft to processing with one queued job', async () => {
      const id = await startUpload();
      await sendAllParts(id);

      const progress = await get(`/videos/${id}/upload`).expect(200);
      expect(progress.body).toEqual({
        part_size_bytes: PART_SIZE,
        total_parts: 2,
        uploaded_parts: [1, 2],
      });

      const completed = await post(`/videos/${id}/upload/complete`).expect(202);
      expect(completed.body).toMatchObject({ id, status: 'processing' });
      await post(`/videos/${id}/upload/complete`).expect(202);

      const video = await videoRepository.findOneByOrFail({ public_id: id });
      const jobs = await queue.getWaiting();
      expect(jobs.map((job) => job.id)).toEqual([video.id]);
    });

    it('returns 409 VIDEO_UPLOAD_INCOMPLETE when parts are missing', async () => {
      const id = await startUpload();

      const res = await post(`/videos/${id}/upload/complete`).expect(409);
      expect(res.body.error).toBe('VIDEO_UPLOAD_INCOMPLETE');
      const status = await get(`/videos/${id}/status`).expect(200);
      expect(status.body.status).toBe('draft');
    });

    it('returns 409 VIDEO_UPLOAD_CLOSED after the completion', async () => {
      const id = await startUpload();
      await sendAllParts(id);
      await post(`/videos/${id}/upload/complete`).expect(202);

      const progress = await get(`/videos/${id}/upload`).expect(409);
      const parts = await post(`/videos/${id}/upload/parts`, {
        part_numbers: [1],
      }).expect(409);
      expect(progress.body.error).toBe('VIDEO_UPLOAD_CLOSED');
      expect(parts.body.error).toBe('VIDEO_UPLOAD_CLOSED');
    });

    it('returns 410 VIDEO_UPLOAD_EXPIRED when the storage discarded it', async () => {
      const id = await startUpload();
      const video = await videoRepository.findOneOrFail({
        where: { public_id: id },
        select: ['storage_key', 'upload_id'],
      });
      await storage.abortMultipartUpload(video.storage_key, video.upload_id);

      const progress = await get(`/videos/${id}/upload`).expect(410);
      const complete = await post(`/videos/${id}/upload/complete`).expect(410);
      expect(progress.body.error).toBe('VIDEO_UPLOAD_EXPIRED');
      expect(complete.body.error).toBe('VIDEO_UPLOAD_EXPIRED');
    });

    it('returns 400 VIDEO_PART_OUT_OF_RANGE for a part above the total', async () => {
      const id = await startUpload();

      const res = await post(`/videos/${id}/upload/parts`, {
        part_numbers: [3],
      }).expect(400);
      expect(res.body.error).toBe('VIDEO_PART_OUT_OF_RANGE');
    });

    it.each([
      ['no parts', []],
      ['part zero', [0]],
      ['repeated parts', [1, 1]],
      ['more than 100 parts', Array.from({ length: 101 }, (_, i) => i + 1)],
    ])('returns 400 when signing %s', async (_, partNumbers) => {
      const id = await startUpload();

      await post(`/videos/${id}/upload/parts`, {
        part_numbers: partNumbers,
      }).expect(400);
    });

    it('allows more than the 10 requests per minute of the other routes', async () => {
      const id = await startUpload();

      for (let i = 0; i < 15; i++) {
        await get(`/videos/${id}/status`).expect(200);
      }
    });
  });

  describe('authorization', () => {
    it('refuses owner routes without a token and for another user', async () => {
      const id = await startUpload();
      const other = await registerAndLogin(app, 'other@example.com');
      const server = app.getHttpServer();

      await request(server).get(`/videos/${id}/upload`).expect(401);
      await request(server).post(`/videos/${id}/upload/parts`).expect(401);
      await request(server).post(`/videos/${id}/upload/complete`).expect(401);
      await request(server).get(`/videos/${id}/status`).expect(401);

      const responses = [
        await get(`/videos/${id}/upload`, other),
        await post(`/videos/${id}/upload/parts`, { part_numbers: [1] }, other),
        await post(`/videos/${id}/upload/complete`, {}, other),
        await get(`/videos/${id}/status`, other),
      ];
      expect(responses.map((res) => [res.status, res.body.error])).toEqual(
        Array(4).fill([403, 'VIDEO_ACCESS_DENIED']),
      );
    });
  });

  describe('GET /videos/:publicId/status', () => {
    it.each(Object.values(VideoStatus))(
      'shows the owner a video in %s',
      async (status) => {
        const error_reason = status === VideoStatus.ERROR ? 'A reason' : null;
        const video = await createVideoInOwnChannel({ status, error_reason });

        const res = await get(`/videos/${video.public_id}/status`).expect(200);
        expect(res.body).toMatchObject({ status, error_reason });
      },
    );
  });

  describe('public routes', () => {
    const server = () => request(app.getHttpServer());
    const content = randomBytes(1000);

    async function createReadyVideo(): Promise<Video> {
      const video = await createVideoInOwnChannel({
        status: VideoStatus.READY,
        original_filename: 'verão.mp4',
      });
      const thumbnailKey = `videos/${video.id}/thumbnail.jpg`;
      await storage.putObject(video.storage_key, content, 'video/mp4');
      await storage.putObject(
        thumbnailKey,
        Buffer.from('jpeg content'),
        'image/jpeg',
      );
      await videoRepository.update(video.id, { thumbnail_key: thumbnailKey });
      return video;
    }

    it('returns the data of a ready video to anyone', async () => {
      const { public_id } = await createReadyVideo();

      const res = await server().get(`/videos/${public_id}`).expect(200);

      expect(res.body).toMatchObject({
        id: public_id,
        title: 'A video',
        channel: { nickname: 'owner' },
      });
      expect(res.body).not.toHaveProperty('storage_key');
    });

    it('streams with 206 for a range request', async () => {
      const { public_id } = await createReadyVideo();

      const res = await server().get(`/videos/${public_id}/stream`).expect(302);
      expect(res.headers['cache-control']).toBe('no-store');
      const file = await requestPresignedUrl(res.headers.location, {
        headers: { Range: 'bytes=0-99' },
      });

      expect(file.status).toBe(206);
      expect(file.headers['content-range']).toBe('bytes 0-99/1000');
      expect(file.body.equals(content.subarray(0, 100))).toBe(true);
    });

    it('downloads the whole file with its original name', async () => {
      const { public_id } = await createReadyVideo();

      const res = await server()
        .get(`/videos/${public_id}/download`)
        .expect(302);
      const file = await requestPresignedUrl(res.headers.location);

      expect(file.status).toBe(200);
      expect(file.headers['content-disposition']).toContain(
        `attachment; filename="ver_o.mp4"; filename*=UTF-8''ver%C3%A3o.mp4`,
      );
      expect(file.body.equals(content)).toBe(true);
    });

    it('delivers the thumbnail as a JPEG', async () => {
      const { public_id } = await createReadyVideo();

      const res = await server()
        .get(`/videos/${public_id}/thumbnail`)
        .expect(302);
      const image = await requestPresignedUrl(res.headers.location);

      expect(image.status).toBe(200);
      expect(image.headers['content-type']).toBe('image/jpeg');
    });

    it('does not limit the number of requests to the stream', async () => {
      const { public_id } = await createReadyVideo();

      for (let i = 0; i < 130; i++) {
        await server().get(`/videos/${public_id}/stream`).expect(302);
      }
    });

    it.each([VideoStatus.DRAFT, VideoStatus.PROCESSING, VideoStatus.ERROR])(
      'returns 404 for a video in %s',
      async (status) => {
        const { public_id } = await createVideoInOwnChannel({ status });

        for (const path of ['', '/stream', '/download', '/thumbnail']) {
          const res = await server()
            .get(`/videos/${public_id}${path}`)
            .expect(404);
          expect(res.body.error).toBe('VIDEO_NOT_FOUND');
        }
      },
    );

    it.each(['AAAAAAAAAAA', 'x', '%00'])(
      'returns 404 for the unknown id %s',
      async (id) => {
        await server().get(`/videos/${id}`).expect(404);
      },
    );
  });
});
