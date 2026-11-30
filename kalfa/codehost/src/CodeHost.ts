/**
 * The two services of a code host, `CodeHost`, which reads, and `Writer`, which writes, and `make` and `writer`, which wrap an adapter's reads and writes.
 *
 * **Details**
 *
 * One call each: `get` takes a `Read` and `write` takes a `Write`, and each gives its own type back. A caller yields the service it needs, so a program that only reads cannot write. An adapter is an entry point of this package or of the package that talks to a host, and it hands `make` its `Reads` and `writer` its `Writes`.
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
 * The service that writes to a code host.
 *
 * @category services
 */
export class Writer extends Context.Service<
  Writer,
  { readonly write: <A, E>(write: Write.Write<A, E>) => Effect.Effect<A, E | WriteError> }
>()("@kalfa/codehost/Writer") {}

/**
 * Wraps an adapter's writes into the service: one span `codehost.<name>` for each write, with the write's attributes. It hands the adapter each write once and never retries, since only the caller knows if a retry is safe.
 *
 * **Details**
 *
 * The span's attributes follow OpenTelemetry's version control names where they exist (`vcs.ref.head.name`, `vcs.ref.base.revision`, `vcs.ref.head.revision`) and `kalfa.codehost.*` where they do not. No path, message or file content is ever an attribute.
 *
 * @category constructors
 */
export const writer = (writes: Write.Writes): Writer["Service"] => ({
  write: (write) => write.to(writes).pipe(Effect.withSpan(`codehost.${write.name}`, { attributes: write.attributes })),
});
