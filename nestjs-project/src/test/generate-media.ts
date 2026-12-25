import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const execFileAsync = promisify(execFile);

/** Runs FFmpeg with a generated source and returns the resulting file. */
export async function generateMedia(
  extension: string,
  args: string[],
): Promise<Buffer> {
  const directory = await mkdtemp(join(tmpdir(), 'streamtube-media-'));
  const file = join(directory, `media.${extension}`);
  try {
    await execFileAsync('ffmpeg', ['-v', 'error', ...args, file]);
    return await readFile(file);
  } finally {
    await rm(directory, { recursive: true });
  }
}

/** Two seconds of test pattern with a tone, 640x360, 25 frames per second. */
export async function generateMp4(): Promise<Buffer> {
  return generateMedia('mp4', [
    ...['-f', 'lavfi', '-i', 'testsrc=duration=2:size=640x360:rate=25'],
    ...['-f', 'lavfi', '-i', 'sine=duration=2'],
    ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ...['-c:a', 'aac'],
  ]);
}

/** Grows an MP4 to the given size with a `free` box, which players skip. */
export function padMp4(mp4: Buffer, totalBytes: number): Buffer {
  const box = Buffer.alloc(totalBytes - mp4.length);
  box.writeUInt32BE(box.length, 0);
  box.write('free', 4, 'ascii');
  return Buffer.concat([mp4, box]);
}
