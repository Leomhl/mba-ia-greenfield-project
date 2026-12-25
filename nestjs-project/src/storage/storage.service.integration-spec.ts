import { randomBytes, randomUUID } from 'node:crypto';
import {
  DeleteBucketCommand,
  DeleteObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import storageConfig from '../config/storage.config';
import { requestPresignedUrl } from '../test/request-presigned-url';
import { StorageService } from './storage.service';

const MIB = 1024 ** 2;

describe('StorageService (integration)', () => {
  let storage: StorageService;

  beforeAll(async () => {
    storage = new StorageService(storageConfig());
    await storage.onModuleInit();
  });

  afterAll(() => {
    storage.onApplicationShutdown();
  });

  async function removeBucket(bucket: string, keys: string[] = []) {
    const { endpoint, region, accessKeyId, secretAccessKey } = storageConfig();
    const client = new S3Client({
      endpoint,
      region,
      forcePathStyle: true,
      credentials: { accessKeyId, secretAccessKey },
    });
    for (const Key of keys) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key }));
    }
    await client.send(new DeleteBucketCommand({ Bucket: bucket }));
    client.destroy();
  }

  const newKey = () => `videos/${randomUUID()}/source`;

  async function putPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: Buffer,
    signedSize = body.length,
  ) {
    const url = await storage.signUploadPart(
      key,
      uploadId,
      partNumber,
      signedSize,
      60,
    );
    return requestPresignedUrl(url, { method: 'PUT', body });
  }

  it('creates the bucket on start and accepts a second start', async () => {
    const bucket = `streamtube-test-${randomUUID()}`;
    const other = new StorageService({ ...storageConfig(), bucket });

    await other.onModuleInit();
    await expect(other.onModuleInit()).resolves.toBeUndefined();

    await other.putObject('probe', Buffer.from('x'), 'text/plain');
    expect(await other.getObjectSize('probe')).toBe(1);
    other.onApplicationShutdown();
    await removeBucket(bucket, ['probe']);
  });

  it('accepts two services creating the same bucket at the same time', async () => {
    const bucket = `streamtube-test-${randomUUID()}`;
    const services = [1, 2].map(
      () => new StorageService({ ...storageConfig(), bucket }),
    );

    await expect(
      Promise.all(services.map((service) => service.onModuleInit())),
    ).resolves.toBeDefined();
    services.forEach((service) => service.onApplicationShutdown());
    await removeBucket(bucket);
  });

  describe('multipart upload', () => {
    it('assembles the parts sent through presigned URLs', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      const first = randomBytes(5 * MIB);
      const second = randomBytes(1000);

      expect((await putPart(key, uploadId, 1, first)).status).toBe(200);
      expect((await putPart(key, uploadId, 2, second)).status).toBe(200);

      const parts = await storage.listParts(key, uploadId);
      expect(
        parts?.map(({ partNumber, sizeBytes }) => [partNumber, sizeBytes]),
      ).toEqual([
        [1, 5 * MIB],
        [2, 1000],
      ]);

      await storage.completeMultipartUpload(key, uploadId, parts!);

      expect(await storage.getObjectSize(key)).toBe(5 * MIB + 1000);
      const file = await requestPresignedUrl(
        await storage.getPublicUrl(key, 60),
      );
      expect(file.body.equals(Buffer.concat([first, second]))).toBe(true);
      expect(file.headers['content-type']).toBe('video/mp4');
    });

    it('signs the URL for the public endpoint, with the length in the signature', async () => {
      const url = new URL(
        await storage.signUploadPart(newKey(), 'upload-id', 1, 1000, 60),
      );

      expect(url.origin).toBe(new URL(storageConfig().publicEndpoint).origin);
      expect(url.searchParams.get('X-Amz-SignedHeaders')).toBe(
        'content-length;host',
      );
      expect(url.search).not.toContain('checksum');
    });

    it.each([
      ['larger', 1001],
      ['smaller', 999],
    ])('refuses a part %s than the signed size', async (_, bodySize) => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');

      const res = await putPart(key, uploadId, 1, randomBytes(bodySize), 1000);

      expect(res.status).toBe(403);
      expect(res.body.toString()).toContain('SignatureDoesNotMatch');
      expect(await storage.listParts(key, uploadId)).toEqual([]);
    });

    it('lists more parts than fit in one page of the storage', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      const partNumbers = Array.from({ length: 1001 }, (_, index) => index + 1);
      for (let i = 0; i < partNumbers.length; i += 50) {
        await Promise.all(
          partNumbers
            .slice(i, i + 50)
            .map((number) => putPart(key, uploadId, number, Buffer.from('x'))),
        );
      }

      const parts = await storage.listParts(key, uploadId);

      expect(parts?.map((part) => part.partNumber)).toEqual(partNumbers);
      await storage.abortMultipartUpload(key, uploadId);
    });

    it('returns null for the parts of an aborted upload', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      await storage.abortMultipartUpload(key, uploadId);

      expect(await storage.listParts(key, uploadId)).toBeNull();
    });

    it('does not fail when another request already completed the upload', async () => {
      const key = newKey();
      const uploadId = await storage.createMultipartUpload(key, 'video/mp4');
      await putPart(key, uploadId, 1, randomBytes(10));
      const parts = (await storage.listParts(key, uploadId))!;
      await storage.completeMultipartUpload(key, uploadId, parts);

      await expect(
        storage.completeMultipartUpload(key, uploadId, parts),
      ).resolves.toBeUndefined();
      expect(await storage.getObjectSize(key)).toBe(10);
    });
  });

  describe('objects', () => {
    it('returns null for the size of a missing object', async () => {
      expect(await storage.getObjectSize(newKey())).toBeNull();
    });

    it('answers a range request with 206 and only the requested bytes', async () => {
      const key = newKey();
      const content = randomBytes(1000);
      await storage.putObject(key, content, 'video/mp4');

      const res = await requestPresignedUrl(
        await storage.getPublicUrl(key, 60),
        { headers: { Range: 'bytes=100-199' } },
      );

      expect(res.status).toBe(206);
      expect(res.headers['content-range']).toBe('bytes 100-199/1000');
      expect(res.body.equals(content.subarray(100, 200))).toBe(true);
    });

    it('delivers the file as an attachment when a download name is given', async () => {
      const key = newKey();
      await storage.putObject(key, Buffer.from('x'), 'video/mp4');

      const res = await requestPresignedUrl(
        await storage.getPublicUrl(key, 60, 'verão.mp4'),
      );

      expect(res.headers['content-disposition']).toBe(
        `attachment; filename="ver_o.mp4"; filename*=UTF-8''ver%C3%A3o.mp4`,
      );
    });

    it('keeps the bucket private: no signature, no access', async () => {
      const key = newKey();
      await storage.putObject(key, Buffer.from('x'), 'video/mp4');
      const url = new URL(await storage.getPublicUrl(key, 60));
      url.search = '';

      expect((await requestPresignedUrl(url.href)).status).toBe(403);
    });

    it('signs worker URLs for the internal endpoint', async () => {
      const key = newKey();
      await storage.putObject(key, Buffer.from('content'), 'video/mp4');
      const url = await storage.getInternalUrl(key, 60);

      expect(new URL(url).origin).toBe(
        new URL(storageConfig().endpoint).origin,
      );
      expect(await (await fetch(url)).text()).toBe('content');
    });
  });
});
