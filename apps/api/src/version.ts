/**
 * The release version that /api/health and the OpenAPI document report.
 * It is this package's own version: the release PR bumps it together with
 * the CLI's (tests/version.test.ts fails when the two differ), so the npm
 * package, the container images and the running API share one number.
 * The embed bundle inlines the JSON; the Docker image reads it from disk.
 */
import pkg from "../package.json" with { type: "json" };

export const API_VERSION: string = pkg.version;
