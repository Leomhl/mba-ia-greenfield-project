import { INestApplication, ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { App } from 'supertest/types';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { DomainExceptionFilter } from '../src/common/filters/domain-exception.filter';
import { ValidationExceptionFilter } from '../src/common/filters/validation-exception.filter';
import { MailService } from '../src/mail/mail.service';

/** The API with the same pipes and filters of `main.ts`. */
export async function createE2eApp(): Promise<INestApplication<App>> {
  const moduleFixture = await Test.createTestingModule({
    imports: [AppModule],
  }).compile();
  const app = moduleFixture.createNestApplication<INestApplication<App>>();
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );
  app.useGlobalFilters(
    new DomainExceptionFilter(),
    new ValidationExceptionFilter(),
  );
  return app.init();
}

/** Goes through the real routes and returns the access token. */
export async function registerAndLogin(
  app: INestApplication<App>,
  email: string,
): Promise<string> {
  const credentials = { email, password: 'password123' };
  const server = app.getHttpServer();
  const sendEmail = jest
    .spyOn(app.get(MailService), 'sendConfirmationEmail')
    .mockResolvedValue(undefined);

  await request(server).post('/auth/register').send(credentials).expect(201);
  const token = sendEmail.mock.calls.at(-1)![2];
  sendEmail.mockRestore();
  await request(server).get('/auth/confirm-email').query({ token });
  const res = await request(server).post('/auth/login').send(credentials);
  return (res.body as { access_token: string }).access_token;
}
