/**
 * The Cloudflare store, the `@kalfa/secrets/cloudflare` entry point: it reads a Worker's secrets on the env of the Worker version that runs.
 *
 * **Details**
 *
 * It imports no other kalfa package. It is the store `cloudflare`, and it only holds: it signs nothing, so a route of any signing key to it
 * stops the start. Its item is the secret's binding name on the Worker, such as `GITHUB_APP_KEY`. A non-empty text there is the value, handed
 * out as a `Redacted` labeled with the name asked for; anything else, the empty text included, is `Missing absent`. Every value's version is
 * the running Worker version's id, since a change to a Worker secret makes a new Worker version. Each read looks at the env again, so the
 * store keeps nothing.
 */
import { Context, Effect, Layer, Redacted, Schema } from "effect";

import * as Name from "./Name.ts";
import * as Store from "./Store.ts";

/**
 * A Worker binding's name, as Cloudflare's config asks: a JavaScript identifier, in ASCII.
 *
 * @category models
 */
export const BindingName = Schema.String.check(
  Schema.isPattern(/^[A-Za-z_$][A-Za-z0-9_$]*$/u),
).pipe(Schema.brand("@kalfa/secrets/cloudflare/BindingName"));

/**
 * The Worker version that runs: its env, and its id, which is the version of every secret on that env.
 *
 * @category services
 */
export class WorkerVersion extends Context.Service<
  WorkerVersion,
  { readonly env: object; readonly version: typeof Name.Version.Type }
>()("@kalfa/secrets/cloudflare/WorkerVersion") {}

/**
 * The running Worker version, from the env and the `version_metadata` binding the runtime gives, as
 * `layer({ env, version: env.CF_VERSION_METADATA })`.
 *
 * **Gotchas**
 *
 * A version id that `Version` refuses is a broken runtime, so the build dies.
 *
 * @category layers
 */
export const layer = (worker: {
  readonly env: object;
  readonly version: { readonly id: string };
}): Layer.Layer<WorkerVersion> =>
  Layer.sync(WorkerVersion, () => ({
    env: worker.env,
    version: Name.Version.make(worker.version.id),
  }));

/**
 * The Cloudflare store: the store `cloudflare`, whose items are binding names. It holds the Worker's secrets and signs nothing.
 *
 * @category stores
 */
export const store = Store.make({
  id: "cloudflare",
  item: BindingName,
  // A Worker secret sits in the isolate's memory. The place decides nothing here: a store with no `signs` never meets the place check.
  place: "memory",
  holds: {
    read: (item: typeof BindingName.Type, name) =>
      WorkerVersion.use(({ env, version }) =>
        Effect.sync(() => {
          // `Reflect.get`, not an own-property check: the runtime's env may be a proxy. No property of `Object.prototype` is a text, so
          // `toString` or `__proto__` never reads as a value.
          const value: unknown = Reflect.get(env, item);

          return typeof value === "string" && value !== ""
            ? new Store.Found({ value: { value: Redacted.make(value, { label: name }), version } })
            : new Store.Missing({ reason: "absent" });
        }),
      ),
  },
});
