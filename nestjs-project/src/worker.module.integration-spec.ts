import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
import { AppModule } from './app.module';
import { VideoProcessingProcessor } from './video-processing/video-processing.processor';
import { WorkerModule } from './worker.module';

describe('WorkerModule (integration)', () => {
  it('loads the processor and the entities it needs', async () => {
    const module = await Test.createTestingModule({
      imports: [WorkerModule],
    }).compile();

    expect(module.get(VideoProcessingProcessor)).toBeDefined();
    expect(module.get(DataSource).hasMetadata('Video')).toBe(true);
    await module.close();
  });

  it('is the only one that consumes the queue: the API has no processor', async () => {
    const module = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    expect(() =>
      module.get(VideoProcessingProcessor, { strict: false }),
    ).toThrow();
    await module.close();
  });
});
