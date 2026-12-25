import { envValidationSchema } from './env.validation';

const requiredEnv = {
  DB_USERNAME: 'user',
  DB_PASSWORD: 'pass',
  DB_NAME: 'db',
  JWT_SECRET: 'secret',
  JWT_REFRESH_SECRET: 'refresh-secret',
  S3_ACCESS_KEY_ID: 'access-key',
  S3_SECRET_ACCESS_KEY: 'secret-key',
};

const validate = (env: Record<string, string>) =>
  envValidationSchema.validate(
    { ...requiredEnv, ...env },
    { allowUnknown: true, abortEarly: false },
  );

describe('envValidationSchema — SWAGGER_ENABLED', () => {
  it('should reject SWAGGER_ENABLED with an invalid value', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'invalid' });
    expect(error).toBeDefined();
    expect(error!.message).toContain('SWAGGER_ENABLED');
  });

  it('should accept SWAGGER_ENABLED=true', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'true' });
    expect(error).toBeUndefined();
  });

  it('should accept SWAGGER_ENABLED=false', () => {
    const { error } = validate({ SWAGGER_ENABLED: 'false' });
    expect(error).toBeUndefined();
  });

  it('should apply default false when SWAGGER_ENABLED is not set', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.SWAGGER_ENABLED).toBe('false');
  });
});

describe('envValidationSchema — storage and videos', () => {
  it.each(['S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY'])(
    'should require %s',
    (variable) => {
      const { error } = envValidationSchema.validate(
        { ...requiredEnv, [variable]: undefined },
        { allowUnknown: true, abortEarly: false },
      );
      expect(error?.message).toContain(variable);
    },
  );

  it('should default the upload part size to 64 MiB', () => {
    const { value, error } = validate({});
    expect(error).toBeUndefined();
    expect(value.VIDEO_UPLOAD_PART_SIZE_BYTES).toBe(67108864);
  });

  it.each([5 * 1024 ** 2, 5 * 1024 ** 3])(
    'should accept a part size of %d bytes',
    (size) => {
      const { error } = validate({
        VIDEO_UPLOAD_PART_SIZE_BYTES: String(size),
      });
      expect(error).toBeUndefined();
    },
  );

  it.each([5 * 1024 ** 2 - 1, 5 * 1024 ** 3 + 1])(
    'should reject a part size of %d bytes, outside the S3 limits',
    (size) => {
      const { error } = validate({
        VIDEO_UPLOAD_PART_SIZE_BYTES: String(size),
      });
      expect(error?.message).toContain('VIDEO_UPLOAD_PART_SIZE_BYTES');
    },
  );
});

describe('test environment', () => {
  it('should not share the queue and the bucket with the running services', () => {
    expect(process.env.QUEUE_PREFIX).toBe('streamtube-test');
    expect(process.env.S3_BUCKET).toBe('streamtube-test');
  });
});
