/** Another checkout may be using the usual port, so a test run can have its own. */
export const appOrigin = `http://127.0.0.1:${process.env.E2E_PORT ?? "5173"}`;

/** The same, to use inside a regular expression. */
export const appOriginPattern = appOrigin.replace(/[./]/g, "\\$&");
