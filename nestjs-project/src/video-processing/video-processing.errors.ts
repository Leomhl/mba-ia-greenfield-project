/** The file can never be processed, so retrying is useless. The message is shown to the owner. */
export class UnprocessableVideoError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnprocessableVideoError';
  }
}
