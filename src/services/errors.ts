export class ServiceError extends Error {
  constructor(
    public readonly status: 400 | 404 | 409 | 422 | 500,
    public readonly code: string,
    message: string,
    public readonly details?: unknown
  ) {
    super(message);
    this.name = "ServiceError";
  }
}

export function isServiceError(error: unknown): error is ServiceError {
  return error instanceof ServiceError;
}
