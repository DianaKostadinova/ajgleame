export function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** The server answered with an error, or (status 0) did not answer at all. */
export class ServerError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }

  /** The server restarted and no longer knows our session. */
  get isUnknownSession(): boolean {
    return this.status === 404;
  }

  /** The server or its tunnel is down. 504 is not: it only means "still dubbing, ask again". */
  get isServerDown(): boolean {
    return this.status === 0 || (this.status >= 500 && this.status <= 503) || (this.status >= 520 && this.status <= 529);
  }
}
