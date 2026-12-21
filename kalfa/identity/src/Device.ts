/**
 * The device a flow runs on, as a port: the id of its key of kind `human`, and signing with that key.
 *
 * **Details**
 *
 * Identity declares the port and never provides it: Secrets' key on a laptop, a key in a browser tab or a test key fills it. It reuses `Signer`, so Identity
 * never holds the private key, and its one failure is `DeviceUnavailable`.
 */
import { Context } from "effect";

import type { DeviceUnavailable } from "./Errors.ts";
import type { Signer } from "./Signed.ts";

/**
 * The device the person runs on: the id of its key of kind `human`, and signing with that key.
 *
 * @category services
 */
export class Device extends Context.Service<Device, Signer<DeviceUnavailable, never>>()(
  "@kalfa/identity/Device",
) {}
