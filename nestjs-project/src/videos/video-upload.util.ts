import type { StoredPart } from '../storage/storage.service';

export function countUploadParts(
  sizeBytes: number,
  partSizeBytes: number,
): number {
  return Math.ceil(sizeBytes / partSizeBytes);
}

/** Every part has the same size, except the last one. */
export function getUploadPartSize(
  partNumber: number,
  sizeBytes: number,
  partSizeBytes: number,
): number {
  return Math.min(partSizeBytes, sizeBytes - (partNumber - 1) * partSizeBytes);
}

export function isUploadComplete(
  parts: StoredPart[],
  sizeBytes: number,
  partSizeBytes: number,
): boolean {
  return (
    parts.length === countUploadParts(sizeBytes, partSizeBytes) &&
    parts.every(
      (part) =>
        part.sizeBytes ===
        getUploadPartSize(part.partNumber, sizeBytes, partSizeBytes),
    )
  );
}
