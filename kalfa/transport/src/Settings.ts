/**
 * The settings `@kalfa/transport` reads: how often a client pings its gateway, and how long `connect` waits for each of the gateway's
 * frames.
 *
 * **Details**
 *
 * An app joins `all` into its own group, which checks each value when the app starts, so a wrong value stops the start with its file and
 * line. Its gateway passes `durations(values).ping` to `Transport.answer`, and its client provides
 * `ConnectWait.layer(durations(values).connectWait)`. Only this entry point loads `@kalfa/config`: the core and `/cloudflare` never do, so
 * a browser client that reads no settings gets the core's own default wait.
 */
import { Setting, type SettingGroup } from "@kalfa/config";
import { Schema } from "effect";
import type { Duration } from "effect";

import { CONNECT_WAIT, PING_INTERVAL } from "./internal/defaults.ts";

/**
 * A ping interval: a length of time above zero, as `30 seconds`, in config's duration text.
 *
 * @category models
 */
export const PingInterval = Setting.DurationText.pipe(
  Schema.brand("@kalfa/transport/PingInterval"),
);

/**
 * A connect wait: a length of time above zero, as `10 seconds`, in config's duration text.
 *
 * @category models
 */
export const ConnectWaitText = Setting.DurationText.pipe(
  Schema.brand("@kalfa/transport/ConnectWait"),
);

/**
 * `transport.ping-interval`, how often a client pings its gateway: the gateway names it in its answer.
 *
 * @category settings
 */
export const pingInterval = Setting.make("transport.ping-interval", PingInterval).pipe(
  Setting.withDefault(PingInterval.make(PING_INTERVAL)),
  Setting.withDescription(
    "How often a client pings the gateway; the gateway names it in its answer, and a ping with no pong by the next one fails the connection.",
  ),
);

/**
 * `transport.connect-wait`, how long `connect` waits for the gateway's challenge, and then for its answer.
 *
 * @category settings
 */
export const connectWait = Setting.make("transport.connect-wait", ConnectWaitText).pipe(
  Setting.withDefault(ConnectWaitText.make(CONNECT_WAIT)),
  Setting.withDescription(
    "How long connect waits for the gateway's challenge, and then for its answer.",
  ),
);

/**
 * Every setting of the package, to join into an app's own group.
 *
 * @category settings
 */
export const all = [pingInterval, connectWait] as const;

/**
 * What `durations` reads: the app's own values, or any record with these fields. A plain text does not compile, so only a value that
 * passed its setting's check is read.
 *
 * @category models
 */
export type Values = Pick<SettingGroup.Values<typeof all>, "pingInterval" | "connectWait">;

const duration = Schema.decodeSync(Schema.DurationFromString);

/**
 * The two values as lengths of time: the ping interval a gateway answers with, and the wait a client provides as `ConnectWait`.
 *
 * @category settings
 */
export const durations = (
  values: Values,
): { readonly ping: Duration.Duration; readonly connectWait: Duration.Duration } => ({
  ping: duration(values.pingInterval),
  connectWait: duration(values.connectWait),
});
