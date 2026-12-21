// The device flow's two requests as they go out: GitHub's route text, which names each in errors and spans, the path on the web
// host, and the JSON body. The live sender, the fake and the flow read them here, so the three cannot drift. Not exported from the
// package.
import { type DateTime, Redacted } from "effect";

import type * as GitHub from "../GitHub.ts";

const CODE_PATH = "/login/device/code";

const TOKEN_PATH = "/login/oauth/access_token";

/** RFC 8628's grant type for a token asked with a device code. */
const GRANT_TYPE = "urn:ietf:params:oauth:grant-type:device_code";

/** The path a device request goes to on GitHub's web host. */
export const pathOf = (request: GitHub.DeviceFlowRequest): string =>
  request._tag === "AskCode" ? CODE_PATH : TOKEN_PATH;

/** GitHub's route text for a device request: static, with no host and no value. */
export const routeOf = (request: GitHub.DeviceFlowRequest): string => `POST ${pathOf(request)}`;

/** When a device request must not go any more: the code's expiry for a token request, none for the code request. */
export const deadlineOf = (request: GitHub.DeviceFlowRequest): DateTime.Utc | undefined =>
  request._tag === "AskToken" ? request.expiresAt : undefined;

/** The JSON body GitHub reads: the scope only when given. The one place the device code is read out of its `Redacted`. */
export const bodyOf = (request: GitHub.DeviceFlowRequest): Readonly<Record<string, string>> =>
  request._tag === "AskCode"
    ? {
        client_id: request.clientId,
        ...(request.scope === undefined ? {} : { scope: request.scope }),
      }
    : {
        client_id: request.clientId,
        device_code: Redacted.value(request.deviceCode),
        grant_type: GRANT_TYPE,
      };
