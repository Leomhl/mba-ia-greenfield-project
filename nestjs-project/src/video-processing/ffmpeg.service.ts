import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Injectable } from '@nestjs/common';
import { parseFfprobeOutput } from './ffprobe-output.util';
import type { VideoProbe } from './ffprobe-output.util';
import { UnprocessableVideoError } from './video-processing.errors';

const execFileAsync = promisify(execFile);

const MINUTE_MS = 60_000;
const PROBE_TIMEOUT_MS = 2 * MINUTE_MS;
const FRAME_TIMEOUT_MS = 5 * MINUTE_MS;
const MEASURE_TIMEOUT_MS = 30 * MINUTE_MS;
const MAX_OUTPUT_BYTES = 32 * 1024 ** 2;
const THUMBNAIL_MAX_WIDTH = 1280;

/**
 * The file comes from a user. These options stop it from being opened as a
 * playlist, or from making FFmpeg read local files.
 */
const INPUT_RESTRICTIONS = [
  '-protocol_whitelist',
  'http,https,tcp,tls',
  '-format_whitelist',
  'mov,matroska,webm,avi',
];

const UNREADABLE_FILE =
  /Invalid data found|moov atom not found|not on whitelist/i;

@Injectable()
export class FfmpegService {
  async probe(url: string): Promise<VideoProbe & { durationSeconds: number }> {
    const output = await this.run(
      'ffprobe',
      [
        '-v',
        'error',
        ...INPUT_RESTRICTIONS,
        '-of',
        'json',
        '-show_format',
        '-show_streams',
        url,
      ],
      PROBE_TIMEOUT_MS,
    );
    const probe = parseFfprobeOutput(output.toString());
    return {
      ...probe,
      durationSeconds:
        probe.durationSeconds ?? (await this.measureDuration(url)),
    };
  }

  /** Returns a JPEG. */
  async captureFrame(url: string, atSeconds: number): Promise<Buffer> {
    const frame = await this.run(
      'ffmpeg',
      [
        '-v',
        'error',
        ...INPUT_RESTRICTIONS,
        // Before the input: seeks instead of decoding everything up to it
        '-ss',
        atSeconds.toFixed(3),
        '-i',
        url,
        '-map',
        '0:V:0',
        '-frames:v',
        '1',
        '-vf',
        `scale='min(${THUMBNAIL_MAX_WIDTH},iw)':-2`,
        '-c:v',
        'mjpeg',
        '-q:v',
        '3',
        '-f',
        'image2pipe',
        '-',
      ],
      FRAME_TIMEOUT_MS,
    );
    if (frame.length > 0) return frame;

    // No frame after that point. Happens in very short videos.
    if (atSeconds > 0) return this.captureFrame(url, 0);
    throw new UnprocessableVideoError('The file has no video stream');
  }

  /**
   * Recordings made by browsers may not declare the duration. Reads the
   * packets, without decoding them, and returns the time of the last one.
   */
  private async measureDuration(url: string): Promise<number> {
    const output = await this.run(
      'ffmpeg',
      [
        '-v',
        'error',
        '-nostats',
        ...INPUT_RESTRICTIONS,
        '-i',
        url,
        '-map',
        '0:V:0',
        '-c',
        'copy',
        '-f',
        'null',
        '-progress',
        'pipe:1',
        '-',
      ],
      MEASURE_TIMEOUT_MS,
    );
    const times = [...output.toString().matchAll(/^out_time_us=(\d+)$/gm)];
    const microseconds = Number(times.at(-1)?.[1]);
    if (!microseconds) {
      throw new UnprocessableVideoError('The file is not a readable video');
    }
    return microseconds / 1_000_000;
  }

  private async run(
    command: string,
    args: string[],
    timeout: number,
  ): Promise<Buffer> {
    try {
      const { stdout } = await execFileAsync(command, args, {
        encoding: 'buffer',
        timeout,
        killSignal: 'SIGKILL',
        maxBuffer: MAX_OUTPUT_BYTES,
      });
      return stdout;
    } catch (err) {
      const stderr = (err as { stderr?: Buffer }).stderr?.toString() ?? '';
      if (UNREADABLE_FILE.test(stderr)) {
        throw new UnprocessableVideoError('The file is not a readable video');
      }
      // The original error carries the command line, which has a signed URL.
      const { code, signal } = err as { code?: unknown; signal?: unknown };
      throw new Error(
        `${command} failed (code ${String(code)}, signal ${String(signal)}): ${stderr.replaceAll(url(args), '<input>').trim()}`,
      );
    }
  }
}

function url(args: string[]): string {
  return args.find((arg) => /^https?:/.test(arg)) ?? '';
}
