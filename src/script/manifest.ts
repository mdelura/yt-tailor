// appsscript.json for the scheduled script, written next to Code.js by vite.script.config.ts.
export const manifest = {
  // Sets which hours the trigger choices in the Apps Script editor mean.
  timeZone: 'Europe/Warsaw',
  runtimeVersion: 'V8',
  exceptionLogging: 'STACKDRIVER',
  // Listed explicitly so Google asks for YouTube and nothing else. Settings are kept in the
  // script's own properties, which need no permission.
  oauthScopes: ['https://www.googleapis.com/auth/youtube'],
  dependencies: {
    enabledAdvancedServices: [{ userSymbol: 'YouTube', serviceId: 'youtube', version: 'v3' }],
  },
  // YTailor calls it from the browser without a Google sign-in, so access must be "anyone";
  // the secret in each request is what keeps others out. It runs as you, with your YouTube access.
  webapp: { executeAs: 'USER_DEPLOYING', access: 'ANYONE_ANONYMOUS' },
};
