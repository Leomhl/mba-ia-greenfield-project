import { NestFactory } from '@nestjs/core';
import { WorkerModule } from './worker.module';

async function bootstrap() {
  const app = await NestFactory.createApplicationContext(WorkerModule);
  // Lets the job in progress finish when the container stops
  app.enableShutdownHooks();
}
void bootstrap();
