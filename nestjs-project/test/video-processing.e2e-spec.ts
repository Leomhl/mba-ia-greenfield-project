import { getQueueToken } from '@nestjs/bullmq';
import { INestApplication, INestApplicationContext } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { App } from 'supertest/types';
import { DataSource } from 'typeorm';
import { VIDEO_PROCESSING_QUEUE } from '../src/queue/queue.constants';
import { cleanAllTables } from '../src/test/create-test-data-source';
import { generateMp4, padMp4 } from '../src/test/generate-media';
import { requestPresignedUrl } from '../src/test/request-presigned-url';
import { waitFor } from '../src/test/wait-for';
import { WorkerModule } from '../src/worker.module';
import { createE2eApp, registerAndLogin } from './e2e-app';

const PART_SIZE = 5 * 1024 ** 2;

// API and worker together: from the draft to the playback.
describe('Video processing (e2e)', () => {
  let app: INestApplication<App>;
  let worker: INestApplicationContext;
  let queue: Queue;
  let token: string;

  beforeAll(async () => {
    app = await createE2eApp();
    queue = app.get(getQueueToken(VIDEO_PROCESSING_QUEUE));
    await cleanAllTables(app.get(DataSource));
    await queue.obliterate({ force: true });
    worker = await (
      await Test.createTestingModule({ imports: [WorkerModule] }).compile()
    ).init();
    token = await registerAndLogin(app, 'owner@example.com');
  });

  afterAll(async () => {
    await worker.close();
    await queue.obliterate({ force: true });
    await app.close();
  });

  const post = (path: string, body: object = {}) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  async function uploadVideo(filename: string, content: Buffer) {
    const created = await post('/videos', {
      filename,
      content_type: 'video/mp4',
      size_bytes: content.length,
    }).expect(201);
    const { id, upload } = created.body;

    const signed = await post(`/videos/${id}/upload/parts`, {
      part_numbers: Array.from(
        { length: upload.total_parts },
        (_, index) => index + 1,
      ),
    }).expect(200);
    for (const part of signed.body.parts) {
      const start = (part.part_number - 1) * upload.part_size_bytes;
      await requestPresignedUrl(part.url, {
        method: 'PUT',
        body: content.subarray(start, start + part.size_bytes),
      });
    }
    await post(`/videos/${id}/upload/complete`).expect(202);
    return id as string;
  }

  const waitForEnd = (id: string) =>
    waitFor(async () => {
      const res = await request(app.getHttpServer())
        .get(`/videos/${id}/status`)
        .set('Authorization', `Bearer ${token}`);
      return res.body.status === 'processing' ? null : res.body;
    });

  it('uploads in two parts, processes, streams and downloads', async () => {
    const server = app.getHttpServer();
    const content = padMp4(await generateMp4(), PART_SIZE + 1000);

    const id = await uploadVideo('My trip.mp4', content);
    expect((await waitForEnd(id)).status).toBe('ready');

    const video = await request(server).get(`/videos/${id}`).expect(200);
    expect(video.body).toMatchObject({
      title: 'My trip',
      width: 640,
      height: 360,
      size_bytes: content.length,
      metadata: { video_codec: 'h264', audio_codec: 'aac' },
    });
    expect(video.body.duration_seconds).toBeCloseTo(2, 1);

    const stream = await request(server).get(`/videos/${id}/stream`);
    const range = await requestPresignedUrl(stream.headers.location, {
      headers: { Range: 'bytes=100-199' },
    });
    expect(range.status).toBe(206);
    expect(range.body.equals(content.subarray(100, 200))).toBe(true);

    const download = await request(server).get(`/videos/${id}/download`);
    const file = await requestPresignedUrl(download.headers.location);
    expect(file.headers['content-disposition']).toContain('My trip.mp4');
    expect(file.body.equals(content)).toBe(true);

    const thumbnail = await request(server).get(`/videos/${id}/thumbnail`);
    const image = await requestPresignedUrl(thumbnail.headers.location);
    expect(image.headers['content-type']).toBe('image/jpeg');
    expect(image.body.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  });

  it('shows the reason when the file is not a video', async () => {
    const id = await uploadVideo('fake.mp4', Buffer.from('not a video'));

    expect(await waitForEnd(id)).toMatchObject({
      status: 'error',
      error_reason: 'The file is not a readable video',
    });
    await request(app.getHttpServer()).get(`/videos/${id}`).expect(404);
  });
});
