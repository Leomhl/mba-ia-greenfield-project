import {
  Inject,
  Injectable,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  CreateBucketCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  paginateListParts,
  PutObjectCommand,
  S3Client,
  S3ServiceException,
  UploadPartCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import storageConfig from '../config/storage.config';
import { buildAttachmentDisposition } from './content-disposition.util';

export interface StoredPart {
  partNumber: number;
  sizeBytes: number;
  etag: string;
}

function isS3Error(err: unknown, ...names: string[]): boolean {
  return err instanceof S3ServiceException && names.includes(err.name);
}

@Injectable()
export class StorageService implements OnModuleInit, OnApplicationShutdown {
  private readonly client: S3Client;
  /** Only signs URLs: the host is part of the signature. */
  private readonly publicClient: S3Client;

  constructor(
    @Inject(storageConfig.KEY)
    private readonly config: ConfigType<typeof storageConfig>,
  ) {
    this.client = this.createClient(config.endpoint);
    this.publicClient = this.createClient(config.publicEndpoint);
  }

  async onModuleInit(): Promise<void> {
    await this.ensureBucket();
  }

  onApplicationShutdown(): void {
    this.client.destroy();
    this.publicClient.destroy();
  }

  async createMultipartUpload(
    key: string,
    contentType: string,
  ): Promise<string> {
    const { UploadId } = await this.client.send(
      new CreateMultipartUploadCommand({
        Bucket: this.config.bucket,
        Key: key,
        ContentType: contentType,
      }),
    );
    return UploadId!;
  }

  /** The storage refuses a body whose length differs from `sizeBytes`. */
  async signUploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    sizeBytes: number,
    expiresIn: number,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new UploadPartCommand({
        Bucket: this.config.bucket,
        Key: key,
        UploadId: uploadId,
        PartNumber: partNumber,
        ContentLength: sizeBytes,
      }),
      { expiresIn },
    );
  }

  /** Returns `null` when the upload was completed, aborted or has expired. */
  async listParts(key: string, uploadId: string): Promise<StoredPart[] | null> {
    const parts: StoredPart[] = [];
    try {
      const pages = paginateListParts(
        { client: this.client },
        { Bucket: this.config.bucket, Key: key, UploadId: uploadId },
      );
      for await (const page of pages) {
        for (const part of page.Parts ?? []) {
          parts.push({
            partNumber: part.PartNumber!,
            sizeBytes: part.Size!,
            etag: part.ETag!,
          });
        }
        // The paginator only looks at the marker, and MinIO sends "0" in the
        // last page: without this check it would start over, forever.
        if (!page.IsTruncated) break;
      }
    } catch (err) {
      if (isS3Error(err, 'NoSuchUpload')) return null;
      throw err;
    }
    return parts;
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: StoredPart[],
  ): Promise<void> {
    try {
      await this.client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.config.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: {
            Parts: parts.map((part) => ({
              PartNumber: part.partNumber,
              ETag: part.etag,
            })),
          },
        }),
      );
    } catch (err) {
      // A concurrent request completed it first. Callers confirm the result
      // with `getObjectSize`.
      if (!isS3Error(err, 'NoSuchUpload')) throw err;
    }
  }

  async abortMultipartUpload(key: string, uploadId: string): Promise<void> {
    await this.client.send(
      new AbortMultipartUploadCommand({
        Bucket: this.config.bucket,
        Key: key,
        UploadId: uploadId,
      }),
    );
  }

  /** Returns `null` when the object does not exist. */
  async getObjectSize(key: string): Promise<number | null> {
    try {
      const { ContentLength } = await this.client.send(
        new HeadObjectCommand({ Bucket: this.config.bucket, Key: key }),
      );
      return ContentLength!;
    } catch (err) {
      if (isS3Error(err, 'NotFound', 'NoSuchKey')) return null;
      throw err;
    }
  }

  async putObject(
    key: string,
    body: Buffer,
    contentType: string,
  ): Promise<void> {
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        Body: body,
        ContentType: contentType,
      }),
    );
  }

  /** URL for clients outside the Compose network. */
  async getPublicUrl(
    key: string,
    expiresIn: number,
    downloadName?: string,
  ): Promise<string> {
    return getSignedUrl(
      this.publicClient,
      new GetObjectCommand({
        Bucket: this.config.bucket,
        Key: key,
        ResponseContentDisposition:
          downloadName && buildAttachmentDisposition(downloadName),
      }),
      { expiresIn },
    );
  }

  /** URL for the worker, inside the Compose network. */
  async getInternalUrl(key: string, expiresIn: number): Promise<string> {
    return getSignedUrl(
      this.client,
      new GetObjectCommand({ Bucket: this.config.bucket, Key: key }),
      { expiresIn },
    );
  }

  private createClient(endpoint: string): S3Client {
    return new S3Client({
      endpoint,
      region: this.config.region,
      credentials: {
        accessKeyId: this.config.accessKeyId,
        secretAccessKey: this.config.secretAccessKey,
      },
      forcePathStyle: true,
      // The default CRC32 would be signed over an empty body in part URLs.
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    });
  }

  private async ensureBucket(): Promise<void> {
    const bucket = { Bucket: this.config.bucket };
    try {
      await this.client.send(new HeadBucketCommand(bucket));
    } catch (err) {
      if (!isS3Error(err, 'NotFound', 'NoSuchBucket')) throw err;
      try {
        await this.client.send(new CreateBucketCommand(bucket));
      } catch (createErr) {
        // The API and the worker may start at the same time.
        if (!isS3Error(createErr, 'BucketAlreadyOwnedByYou')) throw createErr;
      }
    }
  }
}
