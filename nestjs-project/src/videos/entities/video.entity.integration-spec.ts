import { randomUUID } from 'node:crypto';
import { DataSource, Repository } from 'typeorm';
import { RefreshToken } from '../../auth/entities/refresh-token.entity';
import { VerificationToken } from '../../auth/entities/verification-token.entity';
import { Channel } from '../../channels/entities/channel.entity';
import {
  cleanAllTables,
  createTestDataSource,
} from '../../test/create-test-data-source';
import { createUserWithChannel, createVideo } from '../../test/video-factory';
import { User } from '../../users/entities/user.entity';
import { Video, VideoStatus } from './video.entity';

const ALL_ENTITIES = [User, Channel, RefreshToken, VerificationToken, Video];

describe('Video entity (integration)', () => {
  let dataSource: DataSource;
  let videoRepository: Repository<Video>;
  let channel: Channel;

  beforeAll(async () => {
    dataSource = createTestDataSource(ALL_ENTITIES);
    await dataSource.initialize();
    videoRepository = dataSource.getRepository(Video);
  });

  afterAll(async () => {
    await dataSource.destroy();
  });

  beforeEach(async () => {
    await cleanAllTables(dataSource);
    ({ channel } = await createUserWithChannel(dataSource));
  });

  it('should start as draft, without the data filled by the worker', async () => {
    const { id } = await createVideo(dataSource, channel.id);
    const video = await videoRepository.findOneByOrFail({ id });

    expect(video.status).toBe(VideoStatus.DRAFT);
    expect(video.duration_seconds).toBeNull();
    expect(video.metadata).toBeNull();
    expect(video.thumbnail_key).toBeNull();
    expect(video.error_reason).toBeNull();
    expect(video.created_at).toBeInstanceOf(Date);
  });

  it('should enforce unique public_id', async () => {
    const first = await createVideo(dataSource, channel.id);

    await expect(
      createVideo(dataSource, channel.id, { public_id: first.public_id }),
    ).rejects.toThrow(/duplicate key/);
  });

  it('should require an existing channel', async () => {
    await expect(createVideo(dataSource, randomUUID())).rejects.toThrow(
      /foreign key/,
    );
  });

  it('should refuse a status outside the cycle', async () => {
    await expect(
      createVideo(dataSource, channel.id, {
        status: 'published' as VideoStatus,
      }),
    ).rejects.toThrow(/enum/);
  });

  it('should return sizes of 10 GiB as numbers', async () => {
    const { id } = await createVideo(dataSource, channel.id, {
      size_bytes: 10 * 1024 ** 3,
    });

    const video = await videoRepository.findOneByOrFail({ id });
    expect(video.size_bytes).toBe(10737418240);
    expect(video.upload_part_size_bytes).toBe(5242880);
  });

  it('should leave upload_id out of default queries', async () => {
    const { id } = await createVideo(dataSource, channel.id);

    const video = await videoRepository.findOneByOrFail({ id });
    expect(video.upload_id).toBeUndefined();
  });

  it('should load both sides of the relation with the channel', async () => {
    const { id } = await createVideo(dataSource, channel.id);

    const video = await videoRepository.findOneOrFail({
      where: { id },
      relations: ['channel'],
    });
    const owner = await dataSource.getRepository(Channel).findOneOrFail({
      where: { id: channel.id },
      relations: ['videos'],
    });

    expect(video.channel.nickname).toBe(channel.nickname);
    expect(owner.videos.map((item) => item.id)).toEqual([id]);
  });
});
