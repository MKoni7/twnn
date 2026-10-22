// Sentry v11 replaced `sendDefaultPii` with `dataCollection`. Everything personal is switched off; the
// beforeSend scrubber in sentry-sanitize.ts is a second layer (docs/ARCHITECTURE.md §10).
export const SENTRY_DATA_COLLECTION = {
  userInfo: false,
  cookies: false,
  httpHeaders: false,
  httpBodies: [],
  urlQueryParams: false,
  graphQL: { document: false, variables: false },
  genAI: { inputs: false, outputs: false },
  databaseQueryData: false,
  queues: false,
  stackFrameVariables: false,
} as const;
