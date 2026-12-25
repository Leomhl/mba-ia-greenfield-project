import type { VideoMetadata } from '../videos/entities/video.entity';
import { UnprocessableVideoError } from './video-processing.errors';

interface FfprobeStream {
  codec_type?: string;
  codec_name?: string;
  width?: number;
  height?: number;
  avg_frame_rate?: string;
  disposition?: { attached_pic?: number };
  side_data_list?: { rotation?: number }[];
}

interface FfprobeOutput {
  format?: { format_name?: string; duration?: string; bit_rate?: string };
  streams?: FfprobeStream[];
}

export interface VideoProbe {
  /** `null` when the container does not declare it. */
  durationSeconds: number | null;
  width: number;
  height: number;
  metadata: VideoMetadata;
}

function toPositiveNumber(value: string | undefined): number | null {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/** `ffprobe` writes rates as fractions, such as `30000/1001`. */
function parseFrameRate(value: string | undefined): number | null {
  const [numerator, denominator] = (value ?? '').split('/').map(Number);
  const rate = numerator / denominator;
  return Number.isFinite(rate) && rate > 0
    ? Math.round(rate * 1000) / 1000
    : null;
}

/** Phones store portrait videos as landscape plus a rotation. */
function isSideways(stream: FfprobeStream): boolean {
  const rotation = stream.side_data_list?.find((data) => data.rotation);
  return Math.abs(rotation?.rotation ?? 0) % 180 === 90;
}

export function parseFfprobeOutput(json: string): VideoProbe {
  const { format = {}, streams = [] } = JSON.parse(json) as FfprobeOutput;

  // A cover image inside an audio file is also reported as a video stream.
  const video = streams.find(
    (stream) =>
      stream.codec_type === 'video' && !stream.disposition?.attached_pic,
  );
  if (!video?.codec_name || !video.width || !video.height) {
    throw new UnprocessableVideoError('The file has no video stream');
  }
  const audio = streams.find((stream) => stream.codec_type === 'audio');
  const sideways = isSideways(video);

  return {
    durationSeconds: toPositiveNumber(format.duration),
    width: sideways ? video.height : video.width,
    height: sideways ? video.width : video.height,
    metadata: {
      container: format.format_name ?? 'unknown',
      video_codec: video.codec_name,
      audio_codec: audio?.codec_name ?? null,
      frame_rate: parseFrameRate(video.avg_frame_rate),
      bit_rate: toPositiveNumber(format.bit_rate),
    },
  };
}
