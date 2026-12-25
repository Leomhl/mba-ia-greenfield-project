import { randomUUID } from 'node:crypto';
import storageConfig from '../config/storage.config';
import { StorageService } from '../storage/storage.service';
import { generateMedia, generateMp4 } from '../test/generate-media';
import { FfmpegService } from './ffmpeg.service';
import { UnprocessableVideoError } from './video-processing.errors';

const PATTERN = ['-f', 'lavfi', '-i'];

describe('FfmpegService (integration)', () => {
  const ffmpeg = new FfmpegService();
  let storage: StorageService;
  let mp4Url: string;

  beforeAll(async () => {
    storage = new StorageService(storageConfig());
    await storage.onModuleInit();
    mp4Url = await upload(await generateMp4());
  });

  afterAll(() => {
    storage.onApplicationShutdown();
  });

  async function upload(content: Buffer): Promise<string> {
    const key = `videos/${randomUUID()}/source`;
    await storage.putObject(key, content, 'video/mp4');
    return storage.getInternalUrl(key, 600);
  }

  it('reads duration, dimensions and codecs of an MP4', async () => {
    const probe = await ffmpeg.probe(mp4Url);

    expect(probe.durationSeconds).toBeCloseTo(2, 1);
    expect(probe).toMatchObject({
      width: 640,
      height: 360,
      metadata: { video_codec: 'h264', audio_codec: 'aac', frame_rate: 25 },
    });
  });

  it('measures the duration of a WebM that does not declare it', async () => {
    const webm = await generateMedia('webm', [
      ...PATTERN,
      'testsrc=duration=2:size=320x180:rate=25',
      // What a browser recorder produces: a stream with no final header
      ...['-c:v', 'libvpx', '-live', '1'],
    ]);

    const probe = await ffmpeg.probe(await upload(webm));

    expect(probe.durationSeconds).toBeGreaterThan(1.8);
    expect(probe.durationSeconds).toBeLessThan(2.2);
  });

  it('captures a JPEG frame', async () => {
    const frame = await ffmpeg.captureFrame(mp4Url, 1);

    expect(frame.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  });

  it('limits the width of the frame and keeps the proportion', async () => {
    const large = await generateMedia('mp4', [
      ...PATTERN,
      'testsrc=duration=1:size=1920x1080:rate=5',
      ...['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p'],
    ]);

    const frame = await ffmpeg.captureFrame(await upload(large), 0);

    expect(jpegSize(frame)).toEqual({ width: 1280, height: 720 });
  });

  it('uses the first frame when there is none at the requested time', async () => {
    const frame = await ffmpeg.captureFrame(mp4Url, 100);

    expect(frame.subarray(0, 3).toString('hex')).toBe('ffd8ff');
  });

  it('refuses a file that is not a video', async () => {
    const url = await upload(Buffer.from('just some text\n'.repeat(1000)));

    await expect(ffmpeg.probe(url)).rejects.toThrow(UnprocessableVideoError);
  });

  it('refuses a truncated MP4', async () => {
    const url = await upload((await generateMp4()).subarray(0, 5000));

    await expect(ffmpeg.probe(url)).rejects.toThrow(UnprocessableVideoError);
  });

  it('refuses an audio file', async () => {
    const audio = await generateMedia('m4a', [...PATTERN, 'sine=duration=1']);

    await expect(ffmpeg.probe(await upload(audio))).rejects.toThrow(
      'The file has no video stream',
    );
  });

  it('refuses a playlist, which could make the worker open other addresses', async () => {
    const playlist = `#EXTM3U
#EXT-X-TARGETDURATION:2
#EXTINF:2,
${mp4Url}
#EXT-X-ENDLIST
`;

    await expect(
      ffmpeg.probe(await upload(Buffer.from(playlist))),
    ).rejects.toThrow(UnprocessableVideoError);
  });

  it('raises a common error, without the signed URL, when the file cannot be fetched', async () => {
    const url = `${mp4Url}0`;
    const error = await ffmpeg.probe(url).catch((err: Error) => err);

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(UnprocessableVideoError);
    expect((error as Error).message).toContain('ffprobe failed');
    expect((error as Error).message).not.toContain('X-Amz-Signature');
  });
});

/** Reads the dimensions from the start-of-frame marker. */
function jpegSize(jpeg: Buffer): { width: number; height: number } {
  let offset = 2;
  while (jpeg[offset + 1] < 0xc0 || jpeg[offset + 1] > 0xc2) {
    offset += 2 + jpeg.readUInt16BE(offset + 2);
  }
  return {
    height: jpeg.readUInt16BE(offset + 5),
    width: jpeg.readUInt16BE(offset + 7),
  };
}
