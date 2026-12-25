import {
  countUploadParts,
  getUploadPartSize,
  isUploadComplete,
} from './video-upload.util';
import {
  MAX_VIDEO_SIZE_BYTES,
  MIN_UPLOAD_PART_SIZE_BYTES,
} from './videos.constants';

const DEFAULT_PART = 64 * 1024 ** 2;
const S3_MAX_PARTS = 10_000;

describe('upload part layout', () => {
  it('splits 10 GiB in 160 parts of 64 MiB', () => {
    expect(countUploadParts(MAX_VIDEO_SIZE_BYTES, DEFAULT_PART)).toBe(160);
    expect(getUploadPartSize(160, MAX_VIDEO_SIZE_BYTES, DEFAULT_PART)).toBe(
      DEFAULT_PART,
    );
  });

  it('stays under the S3 part limit even with the smallest part size', () => {
    expect(
      countUploadParts(MAX_VIDEO_SIZE_BYTES, MIN_UPLOAD_PART_SIZE_BYTES),
    ).toBeLessThanOrEqual(S3_MAX_PARTS);
  });

  it.each([
    [1, 100, 1],
    [100, 100, 1],
    [101, 100, 2],
    [250, 100, 3],
  ])('splits %d bytes in parts of %d', (size, partSize, expectedParts) => {
    const total = countUploadParts(size, partSize);
    const sizes = Array.from({ length: total }, (_, index) =>
      getUploadPartSize(index + 1, size, partSize),
    );

    expect(total).toBe(expectedParts);
    expect(sizes.reduce((sum, value) => sum + value, 0)).toBe(size);
    expect(Math.min(...sizes)).toBeGreaterThan(0);
  });
});

describe('isUploadComplete', () => {
  const part = (partNumber: number, sizeBytes: number) => ({
    partNumber,
    sizeBytes,
    etag: 'etag',
  });

  it('accepts every part with the expected size', () => {
    expect(isUploadComplete([part(1, 100), part(2, 50)], 150, 100)).toBe(true);
  });

  it('refuses a missing part', () => {
    expect(isUploadComplete([part(1, 100)], 150, 100)).toBe(false);
    expect(isUploadComplete([], 150, 100)).toBe(false);
  });

  it('refuses a part with another size', () => {
    expect(isUploadComplete([part(1, 100), part(2, 51)], 150, 100)).toBe(false);
  });
});
