import * as http from 'node:http';

interface PresignedResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Buffer;
}

/**
 * Uses a URL signed for the public endpoint from inside the container, where
 * that address does not resolve to the storage. The connection goes to the
 * internal endpoint and the `Host` header keeps the signed host, so the storage
 * validates the same signature an outside client would send.
 */
export function requestPresignedUrl(
  presignedUrl: string,
  options: {
    method?: string;
    headers?: http.OutgoingHttpHeaders;
    body?: Buffer;
  } = {},
): Promise<PresignedResponse> {
  const { host, pathname, search } = new URL(presignedUrl);
  const internal = new URL(process.env.S3_ENDPOINT ?? 'http://minio:9000');
  const { method = 'GET', headers, body } = options;

  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: internal.hostname,
        port: internal.port,
        path: pathname + search,
        method,
        headers: {
          Host: host,
          ...(body && { 'Content-Length': body.length }),
          ...headers,
        },
      },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () =>
          resolve({
            status: res.statusCode!,
            headers: res.headers,
            body: Buffer.concat(chunks),
          }),
        );
      },
    );
    // The storage may refuse the request before reading the whole body
    req.on('error', reject);
    req.end(body);
  });
}
