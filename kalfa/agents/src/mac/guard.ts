import { type HumanId, Membership, Sender } from "@kalfa/identity";
import { Ledger } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { Effect, Equal, Option, Schema } from "effect";

import { Agents } from "../Agents.ts";
import { unavailable } from "../ledger/history.ts";
import { Work } from "../program/agent.ts";
import type { makeTurns } from "../program/host.ts";
import { original } from "../program/receipts.ts";
import { key, type Origin, type PreparedIssue } from "../program/work.ts";
import { type Harness, HarnessFailed, NoSession } from "../values.ts";
import { bind } from "./binding.ts";
import { distinct, type Excluded, locations, Place, Storage } from "./worker.ts";

type Host<D extends Program.Declaration, S> = Parameters<typeof makeTurns<D, S>>[1];
type Action = Parameters<Host<Program.Declaration, unknown>["authorize"]>[1];
type Read<A> = Effect.Effect<A, NoSession>;
interface Worker {
  readonly place: Place;
  readonly inspect: (excluded: Excluded) => Read<{ place: Place; clean: boolean }>;
  readonly harness: Harness;
}
type Refuse = (reason: { readonly _tag: "access" | "separation" }) => Effect.Effect<void>;
export interface Workers {
  /** Read the signed receiver's request and contributors independently of the proposal. */
  readonly current: (
    origin: Origin,
    action: Action,
  ) => Read<{
    /** Bound by the receiver to this authenticated asker's private channel. */
    refuse: Refuse;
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
}
type Authority = Effect.Success<ReturnType<Workers["current"]>>;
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
  const launches = new Map<string, { origin: Origin; action: "open" | "reopen"; refuse: Refuse }>();
  const access = Effect.fnUntraced(function* (origin: Origin, action: Action, auth: Authority) {
    const { work, start, caller } = origin;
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
    return auth;
  });
  const separate = Effect.fnUntraced(function* (origin: Origin, place: Place) {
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
      const actual = yield* worker.inspect({
        ...roots,
        workers: pool
          .filter((p) => p !== worker.place)
          .map(({ folder, objects, home }) => ({ folder, objects, home })),
      });
      if (!Schema.is(Place)(actual.place) || !matches(worker.place, actual.place))
        return yield* deny();
      if (matches(place, actual.place)) {
        selected = worker;
        clean = actual.clean;
      }
    }
    if (!selected || !Equal.equals(roots, yield* workers.storage)) return yield* deny();
    return { selected, input, clean };
  });
  const current = Effect.fnUntraced(function* (origin: Origin, action: Action) {
    const auth = yield* workers.current(origin, action);
    return yield* access(origin, action, auth).pipe(
      Effect.catchTags({
        SummonRefused: deny,
        IdentityUnavailable: (e) => unavailable(e.reason),
      }),
      Effect.tapErrorTag("NoSession", () => auth.refuse({ _tag: "access" })),
    );
  });
  const verify = Effect.fnUntraced(function* (
    origin: Origin,
    action: Action,
    issue?: PreparedIssue,
  ) {
    const { place, refuse } = yield* current(origin, action);
    const refusal = () => refuse({ _tag: "separation" });
    const { input, selected, clean } = yield* separate(origin, place).pipe(
      Effect.tapErrorTag("NoSession", refusal),
    );
    // Do not reserve a fresh worker until current access and the request
    // have both been checked, even if inspection took a long time.
    const latest = yield* current(origin, action);
    const request = issue?.entry.body.request;
    if (
      !matches(place, latest.place) ||
      (request?._tag === "prompt" &&
        request.script &&
        !Equal.equals(request.script.senders, latest.senders))
    ) {
      yield* latest.refuse({ _tag: "access" });
      return yield* deny();
    }
    yield* bind(book, origin, place, input.permissions, pool, clean === true, issue).pipe(
      Effect.tapErrorTag("NoSession", refusal),
    );
    if (action === "accept" || action === "reopen") ready.set(key(origin), input);
    return { selected, clean, refuse: latest.refuse, senders: latest.senders };
  }, hidden);
  const authorize = Effect.fnUntraced(function* (origin: Origin, action: Action) {
    // Host authorization can only refuse. The provider leaves a defect
    // unconfirmed, so a storage outage retries the original delivery.
    const { selected, refuse } = yield* verify(origin, action).pipe(
      Effect.catchTag("AgentsUnavailable", (error) =>
        error.reason._tag === "BadRow" ? deny() : Effect.die(error),
      ),
      Effect.mapError(deny),
    );
    if (action === "open" || action === "reopen") {
      const { start, work, caller } = origin;
      launches.set(selected.place.folder.path, { origin: { start, work, caller }, action, refuse });
    }
    return origin.work;
  }, hidden);
  const callbacks: Host<D, S> = {
    ...host,
    contributors: (origin) =>
      verify(origin, "state").pipe(
        Effect.map((auth) => auth.senders),
        Effect.mapError(deny),
      ),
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
  };
  // Capture the receiver before start consumes its authorization. A delayed
  // sign-out can arrive after another asker has already opened a session.
  const signedOut = (folder: string) => {
    const entry = launches.get(folder);
    return () => (entry ? entry.refuse({ _tag: "access" }) : Effect.void);
  };
  const protect = (agents: Agents["Service"]) =>
    Agents.of({
      ...agents,
      open: (input) =>
        agents.open(input).pipe(Effect.tapErrorTag("SignedOut", signedOut(input.folder))),
      reopen: (session, input) =>
        agents
          .reopen(session, input)
          .pipe(Effect.tapErrorTag("SignedOut", signedOut(session.folder))),
    });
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
            yield* entry.refuse({ _tag: "separation" });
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
  return { callbacks, rows, verify, protect };
});
