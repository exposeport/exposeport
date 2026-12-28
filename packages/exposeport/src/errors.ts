/** Every failure the SDK reports carries a stable `code` next to a human-readable message. */
export class ExposePortError extends Error {
  constructor(
    public readonly code: string,
    message: string,
    public readonly status?: number,
  ) {
    super(message);
    this.name = 'ExposePortError';
  }
}

/** Errors that retrying cannot fix: the tunnel stops instead of reconnecting. */
const FINAL_ERROR_CODES: ReadonlySet<string> = new Set([
  'unauthorized',
  'account_suspended',
  'tunnel_released',
  'tunnel_closed',
  'name_taken',
  'name_invalid',
  'name_reserved',
  'name_limit',
  'unsupported_protocol',
  'ticket_invalid',
  'bad_request',
]);

export const isFinalError = (error: unknown): boolean =>
  error instanceof ExposePortError && FINAL_ERROR_CODES.has(error.code);
