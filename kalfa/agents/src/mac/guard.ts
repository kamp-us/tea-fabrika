import { type HumanId, Membership, Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { Cause, Effect, Equal, Option, Schema } from "effect";

import { Work } from "../program/agent.ts";
import type { makeTurns } from "../program/host.ts";
import { original } from "../program/receipts.ts";
import { key, type Origin } from "../program/work.ts";
import { type Harness, HarnessFailed, NoSession, SignedOut } from "../values.ts";
import { bind } from "./binding.ts";
import { distinct, type Folder, locations, Place, Storage } from "./worker.ts";

type Host<D extends Program.Declaration, S> = Parameters<typeof makeTurns<D, S>>[1];
type Action = Parameters<Host<Program.Declaration, unknown>["authorize"]>[1];
type Read<A> = Effect.Effect<A, NoSession>;
interface Worker {
  readonly place: Place;
  readonly inspect: (excluded: readonly Folder[]) => Read<{ place: Place; clean: boolean }>;
  readonly harness: Harness;
}
export interface Workers {
  /** Read the signed receiver's request and contributors independently of the proposal. */
  readonly current: (
    origin: Origin,
    action: Action,
  ) => Read<{
    origin: Origin;
    senders: readonly Sender[];
    owner: HumanId;
    payer: HumanId;
    place: Place;
  }>;
  readonly mayUse: (sender: Sender, origin: Origin) => Effect.Effect<boolean>;
  /** Recheck both service directories. Include every retained worker below. */
  readonly storage: Read<Storage>;
  readonly rows: readonly Worker[];
  /** Only notify the authenticated requester on its private channel. */
  readonly refuse: (reason: { readonly _tag: "access" | "separation" }) => Effect.Effect<void>;
}
const same = Schema.toEquivalence(Work);
const matches = Schema.toEquivalence(Place);
const deny = () => new NoSession();
const hidden = Effect.withTracerEnabled(false);
export const guard = Effect.fnUntraced(function* <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
  workers: Workers,
) {
  const members = yield* Membership;
  const registry = yield* Process;
  const shared = yield* Ledger;
  const inventory = workers.rows.map(({ place, inspect, harness }) => ({
    place: structuredClone(place),
    inspect,
    harness: { ...harness },
  }));
  const pool = inventory.map((w) => w.place);
  const ready = new Map<string, ReturnType<typeof host.open>>();
  const launches = new Map<string, { origin: Origin; action: "open" | "reopen" }>();
  const access = Effect.fnUntraced(function* (origin: Origin, action: Action) {
    const { work, start, caller } = origin;
    const auth = yield* workers.current(origin, action);
    const { place, senders } = auth;
    if (
      !Schema.is(Work)(work) ||
      !Schema.is(Work)(auth.origin.work) ||
      !same(work, auth.origin.work) ||
      start !== auth.origin.start ||
      caller !== auth.origin.caller ||
      senders.at(-1)?.actsFor !== work.starter
    )
      return yield* deny();
    const { request, started } = yield* original(work.agent).pipe(
      Effect.provideService(Ledger, shared),
    );
    const live = yield* registry.whereis(started.name);
    const view = yield* members.view;
    if (
      Option.isNone(view) ||
      Option.isNone(live) ||
      live.value.program !== "agent" ||
      live.value.id !== start ||
      started.id !== start ||
      view.value.id !== request.project ||
      place.project !== request.project ||
      request.human !== auth.owner ||
      auth.owner !== auth.payer ||
      place.owner !== auth.owner ||
      place.harness !== request.harness
    )
      return yield* deny();
    const project = view.value;
    const agent = project.agent(request.human, request.name);
    if (
      !Option.exists(
        agent,
        (a) => Sender.guards.agent(a) && a.key === undefined && a.id === work.agent,
      )
    )
      return yield* deny();
    for (const sender of senders) {
      const current =
        sender.key !== undefined
          ? project.sender(sender.key)
          : Sender.guards.agent(sender) && project.agent(sender.actsFor, sender.name);
      if (!current || !Option.contains(current, sender) || !(yield* workers.mayUse(sender, origin)))
        return yield* deny();
    }
    const allowed = yield* host.authorize(origin, action);
    if (!Schema.is(Work)(allowed) || !same(allowed, work)) return yield* deny();
    return place;
  });
  const separate = Effect.fnUntraced(function* (origin: Origin, place: Place, issue: boolean) {
    const input = host.open(origin);
    const roots = yield* workers.storage;
    if (
      !Schema.is(Storage)(roots) ||
      !Schema.is(Place)(place) ||
      input.folder !== place.folder.path ||
      new Set(pool.map((p) => p.uid)).size !== pool.length ||
      new Set(pool.map((p) => p.setup)).size !== pool.length ||
      !distinct([roots.service, roots.book, ...pool.flatMap(locations)])
    )
      return yield* deny();
    let selected: Worker | undefined;
    let clean = false;
    for (const worker of inventory) {
      const excluded = [
        roots.service,
        roots.book,
        ...pool.filter((p) => p !== worker.place).flatMap(locations),
      ];
      const actual = yield* worker.inspect(excluded);
      if (!Schema.is(Place)(actual.place) || !matches(worker.place, actual.place))
        return yield* deny();
      if (matches(place, actual.place)) {
        selected = worker;
        clean = actual.clean;
      }
    }
    if (!selected || !Equal.equals(roots, yield* workers.storage)) return yield* deny();
    yield* bind(book, origin, place, input.permissions, pool, issue && clean === true);

    return { selected, input, clean };
  });
  const current = (origin: Origin, action: Action) =>
    access(origin, action).pipe(Effect.tapError(() => workers.refuse({ _tag: "access" })));
  const verify = Effect.fnUntraced(function* (origin: Origin, action: Action, issue = false) {
    const place = yield* current(origin, action);
    const { input, selected, clean } = yield* separate(origin, place, issue).pipe(
      Effect.tapError(() => workers.refuse({ _tag: "separation" })),
    );
    // Inspection crosses account boundaries. A grant that expired while a
    // worker answered must not buy a launch, prompt, tool call or result.
    if (!matches(place, yield* current(origin, action))) {
      yield* workers.refuse({ _tag: "access" });
      return yield* deny();
    }
    if (action === "accept" || action === "reopen") ready.set(key(origin), input);
    return { selected, clean };
  }, hidden);
  const authorize = Effect.fnUntraced(function* (origin: Origin, action: Action) {
    const { selected } = yield* verify(origin, action).pipe(Effect.mapError(deny));
    if (action === "open" || action === "reopen") {
      const { start, work, caller } = origin;
      launches.set(selected.place.folder.path, { origin: { start, work, caller }, action });
    }
    return origin.work;
  }, hidden);
  const callbacks: Host<D, S> = {
    ...host,
    lookup: (input) =>
      host
        .lookup(input)
        .pipe(Effect.tapErrorTag("NoSession", () => workers.refuse({ _tag: "access" }))),
    authorize,
    open: (origin) => {
      const input = ready.get(key(origin))!;
      const { caller } = input;
      return {
        ...input,
        caller: {
          ...caller,
          check: (sender: S, action: Parameters<typeof caller.check>[1]) =>
            Effect.flatMap(Effect.isSuccess(authorize(origin, "session")), (ok) =>
              ok ? caller.check(sender, action) : Effect.succeed(false),
            ),
        },
      };
    },
    failure: (cause) =>
      Option.exists(Cause.findErrorOption(cause), Schema.is(SignedOut))
        ? Effect.andThen(workers.refuse({ _tag: "access" }), host.failure(cause))
        : host.failure(cause),
  };
  const rows: Record<string, Harness> = Object.create(null);
  for (const { place, harness } of inventory) {
    const name = place.harness;
    if (rows[name] && !Equal.equals(rows[name].cancels, harness.cancels)) return yield* deny();
    rows[name] = {
      ...(harness.cancels ? { cancels: harness.cancels } : {}),
      start: Effect.fnUntraced(
        function* (folder) {
          const entry = launches.get(folder);
          launches.delete(folder);
          if (!entry) return yield* deny();
          const { selected: worker, clean } = yield* verify(entry.origin, entry.action);
          if (entry.action === "open" && !clean) {
            yield* workers.refuse({ _tag: "separation" });
            return yield* deny();
          }
          if (worker.place.harness !== name || worker.place.folder.path !== folder)
            return yield* deny();
          return yield* worker.harness.start(folder);
        },
        Effect.mapError(() => new HarnessFailed({ operation: "start" })),
        hidden,
      ),
    };
  }
  return { callbacks, rows, verify };
});
