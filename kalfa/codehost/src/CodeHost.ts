/**
 * The service that reads from a code host, and `make`, which wraps an adapter's reads.
 *
 * **Details**
 *
 * One call, `get`, takes a `Read` and gives its own type back. A caller yields `CodeHost` and asks. An adapter is an entry point of this package or of the package that talks to a host, and it hands `make` its `Reads`.
 */
import { Context, Effect } from "effect";
import type { ReadError } from "./Errors.ts";
import type * as Read from "./Read.ts";
import type * as Settings from "./Settings.ts";

/**
 * The service that reads from a code host.
 *
 * @category services
 */
export class CodeHost extends Context.Service<
  CodeHost,
  { readonly get: <A>(read: Read.Read<A>) => Effect.Effect<A, ReadError> }
>()("@kalfa/codehost/CodeHost") {}

/**
 * Wraps an adapter's reads into the service: one `codehost.get` span for each call, and the list limit from the settings.
 *
 * **Details**
 *
 * The span's attributes follow OpenTelemetry's version control names where they exist (`vcs.change.id`, `vcs.change.state`) and `kalfa.codehost.*` where they do not. No title, description or account is ever an attribute.
 *
 * @category constructors
 */
export const make = (reads: Read.Reads, settings: Settings.Values): CodeHost["Service"] => ({
  get: Effect.fn("codehost.get")(function* <A>(read: Read.Read<A>) {
    yield* Effect.annotateCurrentSpan({ "kalfa.codehost.read": read.name, ...read.attributes });

    return yield* read.from(reads, settings.most);
  }),
});
