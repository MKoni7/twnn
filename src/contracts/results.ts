// Uniform result shape for every Server Action (docs/API.md §2, docs/ARCHITECTURE.md §9).

export const ERROR_CODES = [
  "VALIDATION",
  "UNAUTHORIZED",
  "NOT_FOUND",
  "CONFLICT",
  "RATE_LIMITED",
  "TURNSTILE_FAILED",
  "ILLEGAL_TRANSITION",
  "UNAVAILABLE",
  "INTERNAL",
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export type ActionError = {
  code: ErrorCode;
  /** Safe for display; never contains stack traces or private data. */
  message: string;
  fieldErrors?: Record<string, string[]>;
  /** Correlates an INTERNAL error with the server log / Sentry event. */
  reference?: string;
};

export type ActionResult<T> = { ok: true; data: T } | { ok: false; error: ActionError };

export const ok = <T>(data: T): ActionResult<T> => ({ ok: true, data });
export const fail = (code: ErrorCode, message: string, fieldErrors?: Record<string, string[]>): ActionResult<never> => ({
  ok: false,
  error: fieldErrors ? { code, message, fieldErrors } : { code, message },
});

/** Domain rule violation with a stable code, mapped to ActionResult by the action layer. */
export class DomainError extends Error {
  constructor(
    readonly code: Exclude<ErrorCode, "VALIDATION" | "INTERNAL">,
    message: string,
  ) {
    super(message);
    this.name = "DomainError";
  }
}
