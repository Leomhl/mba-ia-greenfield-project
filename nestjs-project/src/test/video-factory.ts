import { randomUUID } from 'node:crypto';
import type { DataSource } from 'typeorm';
import { Channel } from '../channels/entities/channel.entity';
import { User } from '../users/entities/user.entity';
import { Video } from '../videos/entities/video.entity';
import { generatePublicId } from '../videos/public-id.util';

export async function createUserWithChannel(
  dataSource: DataSource,
): Promise<{ user: User; channel: Channel }> {
  const suffix = randomUUID().slice(0, 8);
  const user = await dataSource.getRepository(User).save({
    email: `${suffix}@example.com`,
    password: 'hashed',
  });
  const channel = await dataSource.getRepository(Channel).save({
    name: suffix,
    nickname: suffix,
    user_id: user.id,
  });
  return { user, channel };
}

export async function createVideo(
  dataSource: DataSource,
  channelId: string,
  overrides: Partial<Video> = {},
): Promise<Video> {
  const id = overrides.id ?? randomUUID();
  return dataSource.getRepository(Video).save(
    dataSource.getRepository(Video).create({
      id,
      public_id: generatePublicId(),
      channel_id: channelId,
      title: 'A video',
      original_filename: 'video.mp4',
      content_type: 'video/mp4',
      size_bytes: 1000,
      storage_key: `videos/${id}/source`,
      upload_id: 'upload-id',
      upload_part_size_bytes: 5 * 1024 ** 2,
      ...overrides,
    }),
  );
}
