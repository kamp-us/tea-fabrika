/**
 * The one place each default of Transport lives, as the text a setting is written in: the core reads it as a length of time, and
 * `@kalfa/transport/Settings` gives it as a setting's default, so the two never differ.
 *
 * @internal
 */

/**
 * How long `connect` waits for each of the gateway's two frames.
 *
 * @internal
 */
export const CONNECT_WAIT = "10 seconds";

/**
 * How often a client pings, as a gateway names it in its answer.
 *
 * @internal
 */
export const PING_INTERVAL = "30 seconds";
