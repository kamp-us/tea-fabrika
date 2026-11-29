/**
 * The memory host, the `@kalfa/codehost/memory` entry point: a code host held as a plain value, and the controls to change it.
 *
 * **Details**
 *
 * It imports only this package's own files. The host is a value (`Host`) with pure functions over it, and one service, `MemoryHost`, reads it and takes a step on it. The controls sit on `MemoryHost` and never on `CodeHost`, so product code cannot call them. It answers every change request exactly as held, ignores the limit (the core counts), and gives an empty list for a repository it holds nothing for.
 */
import { Context, Effect, HashMap, Layer, Option, Ref, Result, Schema } from "effect";
import type * as ChangeRequest from "./ChangeRequest.ts";
import * as CodeHost from "./CodeHost.ts";
import type { ReadError } from "./Errors.ts";
import type * as Read from "./Read.ts";
import type * as Settings from "./Settings.ts";

/**
 * A host as a plain value: change requests by id, and the reads made to fail.
 *
 * @category models
 */
export interface Host {
  readonly changeRequests: HashMap.HashMap<ChangeRequest.ChangeRequestId, ChangeRequest.ChangeRequest>;
  readonly failing: ReadonlyMap<Read.Name, ReadError>;
}

/**
 * A host with nothing held and no read failing.
 *
 * @category constructors
 */
export const empty: Host = { changeRequests: HashMap.empty(), failing: new Map() };

/**
 * The failure of `add` and `change`: the id is already held, or it is not.
 *
 * @category errors
 */
export class BadHost extends Schema.TaggedError<BadHost, { readonly brand: unique symbol }>()("BadHost", {
  reason: Schema.Literals(["held", "not held"]),
}) {}

/**
 * Holds a change request. It fails `BadHost` with `held` when its id is already held.
 *
 * @category constructors
 */
export const add = (host: Host, changeRequest: ChangeRequest.ChangeRequest): Result.Result<Host, BadHost> =>
  HashMap.has(host.changeRequests, changeRequest.id)
    ? Result.fail(new BadHost({ reason: "held" }))
    : Result.succeed({
        ...host,
        changeRequests: HashMap.set(host.changeRequests, changeRequest.id, changeRequest),
      });

/**
 * Changes a held change request, as a person or the host would. It fails `BadHost` with `not held` when its id is not held.
 *
 * @category constructors
 */
export const change = (host: Host, changeRequest: ChangeRequest.ChangeRequest): Result.Result<Host, BadHost> =>
  HashMap.has(host.changeRequests, changeRequest.id)
    ? Result.succeed({
        ...host,
        changeRequests: HashMap.set(host.changeRequests, changeRequest.id, changeRequest),
      })
    : Result.fail(new BadHost({ reason: "not held" }));

/**
 * Makes one kind of read fail with an error from now on.
 *
 * @category constructors
 */
export const fail = (host: Host, name: Read.Name, error: ReadError): Host => ({
  ...host,
  failing: new Map(host.failing).set(name, error),
});

/**
 * Makes one kind of read answer again.
 *
 * @category constructors
 */
export const answer = (host: Host, name: Read.Name): Host => {
  const failing = new Map(host.failing);
  failing.delete(name);

  return { ...host, failing };
};

/**
 * The controls: read the host, and take one step on it. A step that fails changes nothing.
 *
 * @category services
 */
export class MemoryHost extends Context.Service<
  MemoryHost,
  {
    readonly get: Effect.Effect<Host>;
    readonly update: (step: (host: Host) => Result.Result<Host, BadHost>) => Effect.Effect<void, BadHost>;
  }
>()("@kalfa/codehost/MemoryHost") {}

/**
 * A memory host that starts as `host`, with the settings the core reads: the service and its controls. Each build starts on its own.
 *
 * @category layers
 */
export const layer = (host: Host, settings: Settings.Values): Layer.Layer<CodeHost.CodeHost | MemoryHost> =>
  Layer.effectContext(
    Effect.gen(function* () {
      const cell = yield* Ref.make(host);

      // A read the host was made to fail fails with its error, whatever it holds.
      const answering = <A>(name: Read.Name, held: (now: Host) => A): Effect.Effect<A, ReadError> =>
        Effect.flatMap(Ref.get(cell), (now) =>
          Option.match(Option.fromNullishOr(now.failing.get(name)), {
            onNone: () => Effect.succeed(held(now)),
            onSome: Effect.fail,
          }),
        );

      const reads: Read.Reads = {
        changeRequest: (id) => answering("changeRequest", (now) => HashMap.get(now.changeRequests, id)),
        changeRequests: (repository, filter) =>
          answering("changeRequests", (now) =>
            HashMap.toValues(now.changeRequests).filter(
              (each) => each.id.repository === repository && filter.matches(each),
            ),
          ),
      };

      const controls: MemoryHost["Service"] = {
        get: Ref.get(cell),
        update: (step) =>
          Ref.modify(cell, (now): [Result.Result<void, BadHost>, Host] => {
            const next = step(now);

            return Result.isSuccess(next)
              ? [Result.succeed(undefined), next.success]
              : [Result.fail(next.failure), now];
          }).pipe(Effect.flatMap(Effect.fromResult)),
      };

      return Context.make(CodeHost.CodeHost, CodeHost.make(reads, settings)).pipe(Context.add(MemoryHost, controls));
    }),
  );
