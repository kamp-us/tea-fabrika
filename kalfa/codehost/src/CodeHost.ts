/**
 * The two services of a code host, `CodeHost`, which reads, and `Writer`, which writes, and `make`, which wraps an adapter's reads.
 *
 * **Details**
 *
 * One call each: `get` takes a `Read` and `write` takes a `Write`, and each gives its own type back. A caller yields the service it needs, so a program that only reads cannot write. An adapter is an entry point of this package, and it hands `make` its `Reads`, provides `writerOver` its own adapter values as its `Writer` and provides the adapter service of each kind of write it fills.
 */
import { Context, Effect } from "effect";
import type { ReadError, WriteError } from "./Errors.ts";
import type * as Read from "./Read.ts";
import type * as Settings from "./Settings.ts";
import type * as Write from "./Write.ts";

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

/**
 * The service that writes to a code host. A write keeps its kind's adapter service as a requirement, so a write the host does not offer does not compile.
 *
 * **Details**
 *
 * Every write goes through `write`, so an app that records writes provides a `Writer` built over the adapter's one and sees each of them.
 *
 * @category services
 */
export class Writer extends Context.Service<
  Writer,
  { readonly write: <A, E, R>(write: Write.Write<A, E, R>) => Effect.Effect<A, E | WriteError, R> }
>()("@kalfa/codehost/Writer") {}
