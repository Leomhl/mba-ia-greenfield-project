import { generatePublicId, isPublicId } from './public-id.util';

describe('public id', () => {
  it('generates 11 URL-safe characters', () => {
    const id = generatePublicId();

    expect(id).toMatch(/^[A-Za-z0-9_-]{11}$/);
    expect(encodeURIComponent(id)).toBe(id);
  });

  it('does not repeat in a large sample', () => {
    const ids = Array.from({ length: 10_000 }, generatePublicId);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('recognizes only its own format', () => {
    expect(isPublicId(generatePublicId())).toBe(true);
    expect(isPublicId('short')).toBe(false);
    expect(isPublicId('abcdefghij\0')).toBe(false);
    expect(isPublicId('abcdefghijkl')).toBe(false);
  });
});
