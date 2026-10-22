import "server-only";
import { appEnv } from "./env";

// Structured logger. Redacts query strings, tokens, emails, phones, cookies and auth headers
// (docs/ARCHITECTURE.md §10). JSON lines in staging/production, readable text elsewhere.

type Level = "debug" | "info" | "warn" | "error";
const SENSITIVE_KEY = /token|authorization|cookie|password|passwd|secret|api[-_]?key|email|phone|^t$|session|jwt|bearer/i;
const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
const URL_QUERY = /(\bhttps?:\/\/[^\s"'?#]+|\B\/[\w\-./]+)\?[^\s"'#]*/g;
const PHONE = /\+?\d[\d\s().-]{8,}\d/g;

/** Tracking tokens appear as `t=<token>` even outside URLs (e.g. in a bare query string). */
const TOKEN_PARAM = /([?&]|\b)t=[A-Za-z0-9_-]{20,}/g;

export function redactString(value: string): string {
  return value.replace(URL_QUERY, "$1?[redacted]").replace(TOKEN_PARAM, "$1t=[redacted]").replace(EMAIL, "[email]").replace(PHONE, "[phone]");
}

export function redact(value: unknown, depth = 0): unknown {
  if (typeof value === "string") return redactString(value);
  if (value === null || typeof value !== "object") return value;
  if (depth > 6) return "[truncated]";
  if (value instanceof Error) return { name: value.name, message: redactString(value.message) };
  if (Array.isArray(value)) return value.map((v) => redact(v, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(value)) out[k] = SENSITIVE_KEY.test(k) ? "[redacted]" : redact(v, depth + 1);
  return out;
}

/** Logging must never throw; an undeterminable environment is treated as production. */
function safeAppEnv() {
  try {
    return appEnv();
  } catch {
    return "production";
  }
}

function emit(level: Level, message: string, context?: Record<string, unknown>) {
  const entry = { level, time: new Date().toISOString(), message: redactString(message), ...(context ? { context: redact(context) } : {}) };
  const env = safeAppEnv();
  const line = env === "production" || env === "staging" ? JSON.stringify(entry) : `[${level}] ${entry.message}${context ? " " + JSON.stringify(entry.context) : ""}`;
  (level === "error" ? console.error : level === "warn" ? console.warn : console.log)(line);
}

export const logger = {
  debug: (m: string, c?: Record<string, unknown>) => emit("debug", m, c),
  info: (m: string, c?: Record<string, unknown>) => emit("info", m, c),
  warn: (m: string, c?: Record<string, unknown>) => emit("warn", m, c),
  error: (m: string, c?: Record<string, unknown>) => emit("error", m, c),
};
