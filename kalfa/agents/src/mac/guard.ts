import { type HumanId, Membership, Sender } from "@kalfa/identity";
import { Ledger, Unreachable } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { Effect, Equal, Option, Redacted, Schema } from "effect";

import { Agents } from "../Agents.ts";
import { type AgentsUnavailable, unavailable } from "../ledger/history.ts";
import { Work } from "../program/agent.ts";
import type { makeTurns } from "../program/host.ts";
import { original } from "../program/receipts.ts";
import { key, type Origin, type PreparedIssue } from "../program/work.ts";
import { type Harness, HarnessFailed, NoSession } from "../values.ts";
import { bind } from "./binding.ts";
import { distinct, type Excluded, locations, Place, Storage } from "./worker.ts";

type Host<D extends Program.Declaration, S> = Parameters<typeof makeTurns<D, S>>[1];
type Action = Parameters<Host<Program.Declaration, unknown>["authorize"]>[1];
type Unstarted = Parameters<Host<Program.Declaration, unknown>["authorize"]>[2];
type Read<A> = Effect.Effect<A, NoSession>;
/** NoSession is a no for good. Trouble that can pass has a type of its own. */
type Asked<A> = Effect.Effect<A, NoSession | AgentsUnavailable>;
interface Worker {
  readonly place: Place;
  readonly inspect: (excluded: Excluded) => Read<{ place: Place; clean: boolean }>;
  readonly harness: Harness;
}
type Why = "access" | "separation";
type Refuse = (reason: { readonly _tag: Why }) => Effect.Effect<void>;
export interface Workers {
  /** Read the signed receiver's request and contributors independently of the proposal. */
  readonly current: (
    origin: Origin,
    action: Action,
  ) => Asked<{
    /** Bound by the receiver to this authenticated asker's private channel. */
    refuse: Refuse;
    origin: Origin;
    senders: readonly Sender[];
    owner: HumanId;
    payer: HumanId;
    place: Place;
  }>;
  readonly mayUse: (sender: Sender, origin: Origin) => Effect.Effect<boolean, AgentsUnavailable>;
  /** Recheck both service directories. Include every retained worker below. */
  readonly storage: Read<Storage>;
  readonly rows: readonly Worker[];
}
type Authority = Effect.Success<ReturnType<Workers["current"]>>;
const same = Schema.toEquivalence(Work);
const matches = Schema.toEquivalence(Place);
const deny = () => new NoSession();
/** It may be there at the next look. */
const away = (what: string) => unavailable(new Unreachable({ cause: Redacted.make(what) }));
/** The Mac's own folders and accounts did not pass. That says nothing about who may, and it can pass
 * later. Nothing starts until it does. */
class Unready extends Schema.TaggedError<Unready>()("Unready", {}) {}
const unready = () => new Unready();
/** Only who may refuses a prompt that never started. After any other failure it waits. */
const later =
  (prompt: Unstarted) =>
  <A, E extends { readonly _tag: string }>(check: Effect.Effect<A, E>) =>
    check.pipe(
      Effect.catch((error) =>
        prompt && error._tag !== "NoSession" ? Effect.die(error) : Effect.fail(error),
      ),
    );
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
  const launches = new Map<
    string,
    { origin: Origin; action: "open" | "reopen"; prompt: Unstarted; refuse: Refuse }
  >();
  /** What each job's person heard last. A prompt that waits is asked for every few seconds, and
   * does not say the same again until the check has passed. */
  const heard = new Map<string, Why>();
  const tell = (origin: Origin, refuse: Refuse, why: Why, prompt: Unstarted) =>
    Effect.suspend(() => {
      const name = key(origin);
      if (prompt && heard.get(name) === why) return Effect.void;
      heard.set(name, why);
      return refuse({ _tag: why });
    });
  /** Who may, by the rows of everybody who has a say. It tells nobody. */
  const access = Effect.fnUntraced(function* (
    origin: Origin,
    auth: Authority,
    /** What to say while the agent's process is not up, if that matters. */
    down: NoSession | AgentsUnavailable | undefined,
    ask: Asked<typeof Work.Type>,
  ) {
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
      (Option.isSome(live) && (live.value.program !== "agent" || live.value.id !== start)) ||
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
    const allowed = yield* ask;
    if (!Schema.is(Work)(allowed) || !same(allowed, work)) return yield* deny();
    // Last, since every no above is final.
    if (Option.isNone(live) && down) return yield* down;
    return auth;
  });
  const may = (...input: Parameters<typeof access>) =>
    access(...input).pipe(
      Effect.catchTags({
        SummonRefused: deny,
        IdentityUnavailable: (e) => unavailable(e.reason),
      }),
    );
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
  const current = Effect.fnUntraced(function* (origin: Origin, action: Action, prompt: Unstarted) {
    const auth = yield* workers.current(origin, action);
    // A step that runs again after a restart hands its prompt over before its process is up. It
    // would never be up if that stopped the step.
    const starting = prompt === "starting" ? away("the agent's process") : deny();
    const down = prompt === "queued" ? undefined : starting;
    return yield* may(origin, auth, down, host.authorize(origin, action, prompt)).pipe(
      Effect.tapErrorTag("NoSession", () => tell(origin, auth.refuse, "access", prompt)),
    );
  });
  const look = Effect.fnUntraced(
    function* (origin: Origin) {
      const down = away("the agent's process");
      const allowed = Effect.flatMap(workers.current(origin, "state"), (auth) =>
        may(origin, auth, down, host.look(origin)),
      );
      const { place } = yield* allowed;
      yield* separate(origin, place).pipe(Effect.mapError(() => away("the folder check")));
      // The folders take a while, and access can go away in that time.
      yield* allowed;
      return origin.work;
    },
    // A read asks the book to keep nothing, so there is nothing to refuse.
    Effect.catchTag("AgentsRefused", Effect.die),
    hidden,
  );
  const inspected = Effect.fnUntraced(function* (
    origin: Origin,
    action: Action,
    prompt?: Unstarted,
    issue?: PreparedIssue,
  ) {
    const { place, refuse } = yield* current(origin, action, prompt);
    const refusal = Effect.fnUntraced(function* () {
      yield* tell(origin, refuse, "separation", prompt);
      return yield* unready();
    });
    const { input, selected, clean } = yield* separate(origin, place).pipe(
      Effect.catchTag("NoSession", refusal),
    );
    // Do not reserve a fresh worker until current access and the request
    // have both been checked, even if inspection took a long time.
    const latest = yield* current(origin, action, prompt);
    const request = issue?.entry.body.request;
    if (
      !matches(place, latest.place) ||
      (request?._tag === "prompt" &&
        request.script &&
        !Equal.equals(request.script.senders, latest.senders))
    ) {
      // The person's worker changed in between. The next look sees one or the other.
      if (prompt) return yield* unready();
      yield* latest.refuse({ _tag: "access" });
      return yield* deny();
    }
    yield* bind(book, origin, place, input.permissions, pool, clean === true, issue).pipe(
      Effect.catchTag("NoSession", refusal),
    );
    // A worker that is not clean passes here, and still fails its first launch.
    if (clean || (action !== "accept" && action !== "open")) heard.delete(key(origin));
    if (action === "accept" || action === "reopen") ready.set(key(origin), input);
    return { selected, clean, refuse: latest.refuse, senders: latest.senders };
  }, hidden);
  const verify = (origin: Origin, action: Action, issue?: PreparedIssue) =>
    inspected(origin, action, undefined, issue).pipe(Effect.catchTag("Unready", deny));
  const authorize = Effect.fnUntraced(function* (
    origin: Origin,
    action: Action,
    prompt?: Unstarted,
  ) {
    // Host authorization can only refuse. The provider leaves a defect
    // unconfirmed, so a storage outage retries the original delivery.
    if (prompt === "queued") {
      yield* current(origin, action, prompt).pipe(later(prompt), Effect.mapError(deny));
      return origin.work;
    }
    const { selected, refuse } = yield* inspected(origin, action, prompt).pipe(
      later(prompt),
      Effect.catchTag("AgentsUnavailable", (error) =>
        error.reason._tag === "BadRow" ? deny() : Effect.die(error),
      ),
      Effect.mapError(deny),
    );
    if (action === "open" || action === "reopen") {
      const { start, work, caller } = origin;
      launches.set(selected.place.folder.path, {
        origin: { start, work, caller },
        action,
        prompt,
        refuse,
      });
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
    look,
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
          const { origin, action, prompt, refuse } = entry;
          const { selected: worker, clean } = yield* inspected(origin, action, prompt).pipe(
            later(prompt),
          );
          if (action === "open" && !clean) {
            yield* tell(origin, refuse, "separation", prompt);
            return yield* later(prompt)(unready());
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
