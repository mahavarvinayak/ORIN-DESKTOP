// The app's links all arrive as orin://.
export const APP_SCHEMES = ["orin"];

/** `orin://<path>`. */
export const appSchemePrefixes = (path) => APP_SCHEMES.map((scheme) => `${scheme}://${path}`);
