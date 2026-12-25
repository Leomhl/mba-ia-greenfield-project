import { parseFfprobeOutput } from './ffprobe-output.util';
import { UnprocessableVideoError } from './video-processing.errors';

const video = {
  codec_type: 'video',
  codec_name: 'h264',
  width: 1920,
  height: 1080,
  avg_frame_rate: '30000/1001',
};
const audio = { codec_type: 'audio', codec_name: 'aac' };
const format = {
  format_name: 'mov,mp4,m4a,3gp,3g2,mj2',
  duration: '63.500000',
  bit_rate: '4500000',
};

const parse = (output: object) => parseFfprobeOutput(JSON.stringify(output));

describe('parseFfprobeOutput', () => {
  it('reads duration, dimensions and metadata', () => {
    expect(parse({ streams: [video, audio], format })).toEqual({
      durationSeconds: 63.5,
      width: 1920,
      height: 1080,
      metadata: {
        container: 'mov,mp4,m4a,3gp,3g2,mj2',
        video_codec: 'h264',
        audio_codec: 'aac',
        frame_rate: 29.97,
        bit_rate: 4500000,
      },
    });
  });

  it.each([90, -90, 270])(
    'swaps the dimensions of a video rotated by %d degrees',
    (rotation) => {
      const rotated = { ...video, side_data_list: [{ rotation }] };

      expect(parse({ streams: [rotated], format })).toMatchObject({
        width: 1080,
        height: 1920,
      });
    },
  );

  it('keeps the dimensions of a video rotated by 180 degrees', () => {
    const rotated = { ...video, side_data_list: [{ rotation: 180 }] };

    expect(parse({ streams: [rotated], format }).width).toBe(1920);
  });

  it('returns null for what the file does not declare', () => {
    const result = parse({
      streams: [{ ...video, avg_frame_rate: '0/0' }],
      format: { format_name: 'matroska,webm', duration: 'N/A' },
    });

    expect(result.durationSeconds).toBeNull();
    expect(result.metadata).toMatchObject({
      audio_codec: null,
      frame_rate: null,
      bit_rate: null,
    });
  });

  it.each([
    ['no streams', []],
    ['only audio', [audio]],
    [
      'only a cover image',
      [audio, { ...video, disposition: { attached_pic: 1 } }],
    ],
  ])('refuses a file with %s', (_, streams) => {
    expect(() => parse({ streams, format })).toThrow(UnprocessableVideoError);
  });
});
