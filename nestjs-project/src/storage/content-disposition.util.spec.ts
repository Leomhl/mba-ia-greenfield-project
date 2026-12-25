import { buildAttachmentDisposition } from './content-disposition.util';

describe('buildAttachmentDisposition', () => {
  it('keeps a plain name as it is', () => {
    expect(buildAttachmentDisposition('trip.mp4')).toBe(
      `attachment; filename="trip.mp4"; filename*=UTF-8''trip.mp4`,
    );
  });

  it('encodes accented names and offers an ASCII fallback', () => {
    expect(buildAttachmentDisposition('férias de verão.mp4')).toBe(
      `attachment; filename="f_rias de ver_o.mp4"; filename*=UTF-8''f%C3%A9rias%20de%20ver%C3%A3o.mp4`,
    );
  });

  it('does not let quotes or line breaks end the header value', () => {
    const header = buildAttachmentDisposition('a"; x="b\r\nSet-Cookie: c.mp4');

    expect(header).not.toMatch(/[\r\n]/);
    expect(header.split(';')[1]).toBe(' filename="a_');
    expect(header.match(/"/g)).toHaveLength(2);
  });

  it("encodes the characters that encodeURIComponent leaves out: '()*", () => {
    expect(buildAttachmentDisposition("it's (1)*.mp4")).toContain(
      `filename*=UTF-8''it%27s%20%281%29%2A.mp4`,
    );
  });
});
