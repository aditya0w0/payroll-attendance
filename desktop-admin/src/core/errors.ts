export type DomainErrorCode =
  | "CONFIG_ERROR"
  | "NETWORK_ERROR"
  | "AUTH_ERROR"
  | "OAUTH_ERROR"
  | "KEYCHAIN_ERROR"
  | "API_ERROR"
  | "IO_ERROR"
  | "UNKNOWN_ERROR";

export class DomainError extends Error {
  public readonly code: DomainErrorCode;
  public readonly retryable: boolean;
  public readonly status?: number;

  constructor(
    message: string,
    code: DomainErrorCode = "UNKNOWN_ERROR",
    retryable = false,
    status?: number
  ) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.retryable = retryable;
    this.status = status;
  }

  static fromUnknown(err: unknown): DomainError {
    if (err instanceof DomainError) {
      return err;
    }
    if (typeof err === "object" && err !== null) {
      const record = err as Record<string, unknown>;
      const message =
        typeof record.message === "string"
          ? record.message
          : typeof record.error === "string"
          ? record.error
          : "An unexpected error occurred.";
      const code = (
        typeof record.code === "string" ? record.code : "UNKNOWN_ERROR"
      ) as DomainErrorCode;
      const retryable = Boolean(record.retryable);
      const status = typeof record.status === "number" ? record.status : undefined;
      return new DomainError(message, code, retryable, status);
    }
    if (typeof err === "string") {
      return new DomainError(err, "UNKNOWN_ERROR", false);
    }
    return new DomainError("An unexpected error occurred.", "UNKNOWN_ERROR", false);
  }
}
