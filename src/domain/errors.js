// Typed API error with consistent codes (blueprint §15: consistent error codes).
export class ApiError extends Error {
  constructor(code, message, details) { super(message); this.name = 'ApiError'; this.code = code; this.details = details }
}
export const fail = (code, message, details) => { throw new ApiError(code, message, details) }
export const ensure = (cond, code, message, details) => { if (!cond) fail(code, message, details) }
