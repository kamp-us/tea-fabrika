import { Refused } from "@kalfa/container";
import { type HumanId, Membership, Sender } from "@kalfa/identity";
import { Ledger, Unreachable } from "@kalfa/ledger";
import { Process, type Program } from "@kalfa/program";
import { Cause, Effect, Equal, Option, Redacted, Schema } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { Agents } from "../Agents.ts";
import { type AgentsUnavailable, unavailable } from "../ledger/history.ts";
import { Work } from "../program/agent.ts";
import type { makeTurns } from "../program/host.ts";
import { original } from "../program/receipts.ts";
import { key, type Origin, type PreparedIssue } from "../program/work.ts";
import { type Harness, HarnessFailed, NoSession } from "../values.ts";
import { bind, digestOf } from "./binding.ts";
import { folderOf, type Homes, makeHomes, type SessionHome } from "./homes.ts";
import { words } from "./words.ts";

type Turns<D extends Program.Declaration, S> = Parameters<typeof makeTurns<D, S>>[1];
/** What `makeTurns` needs, without the two answers a session home gives: its folder, and whether a session's work ended. */
export type Host<D extends Program.Declaration, S> = Omit<Turns<D, S>, "exited" | "open"> & {
  readonly open: (origin: Origin) => Omit<ReturnType<Turns<D, S>["open"]>, "folder">;
};
type Action = Parameters<Turns<Program.Declaration, unknown>["authorize"]>[1];
type Unstarted = Parameters<Turns<Program.Declaration, unknown>["authorize"]>[2];
/** NoSession is a no for good. Trouble that can pass has a type of its own. */
type Asked<A> = Effect.Effect<A, NoSession | AgentsUnavailable>;
type Why = { readonly _tag: "access" } | { readonly _tag: "separation"; readonly why: string };
type Refuse = (reason: Why) => Effect.Effect<void>;
export interface Sessions extends Homes {
  /** Read the signed receiver's request and contributors independently of the proposal. */
  readonly current: (
    origin: Origin,
    action: Action,
  ) => Asked<{
    /** Bound by the receiver to this authenticated asker's private channel. `why` is a whole sentence for that person. */
    refuse: Refuse;
    origin: Origin;
    senders: readonly Sender[];
    owner: HumanId;
    payer: HumanId;
  }>;
  readonly mayUse: (sender: Sender, origin: Origin) => Effect.Effect<boolean, AgentsUnavailable>;
  /** By the name a summon gives. A harness runs in the home, so it can set no environment variable for its program. */
  readonly harnesses: Readonly<
    Record<
      string,
      {
        readonly harness: Harness;
        /**
         * Puts the owner's login into the home, through standard input. It runs at every start, before the harness. It
         * fails as `fill` does, but the text of its failures is left out, since that could hold the login. Use the home
         * it is given: `home(origin).read` of the same job waits for this start, and so for ever.
         */
        readonly signIn?: (
          home: SessionHome,
          who: { readonly origin: Origin; readonly owner: HumanId },
        ) => Effect.Effect<void, NoSession | Refused>;
      }
    >
  >;
}
type Authority = Effect.Success<ReturnType<Sessions["current"]>>;
const same = Schema.toEquivalence(Work);
const deny = () => new NoSession();
/** It may be there at the next look. */
const away = (what: string) => unavailable(new Unreachable({ cause: Redacted.make(what) }));
/** Only who may refuses a prompt that never started. After any other failure it waits. */
const later =
  (prompt: Unstarted | boolean) =>
  <A, E extends { readonly _tag: string }, R>(check: Effect.Effect<A, E, R>) =>
    check.pipe(
      Effect.catch((error) =>
        prompt && error._tag !== "NoSession" ? Effect.die(error) : Effect.fail(error),
      ),
    );
const hidden = Effect.withTracerEnabled(false);
export const guard = Effect.fnUntraced(function* <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
  sessions: Sessions,
) {
  const members = yield* Membership;
  const registry = yield* Process;
  const shared = yield* Ledger;
  const harnesses = new Map(Object.entries(sessions.harnesses));
  const homes = yield* makeHomes(book, sessions);
  const ready = new Map<string, ReturnType<Turns<D, S>["open"]>>();
  const launches = new Map<
    string,
    { origin: Origin; action: "open" | "reopen"; prompt: Unstarted; refuse: Refuse }
  >();
  /** What each job's person has heard. A prompt that waits is asked for every few seconds, and does not say the same again
   * until the check has passed. */
  const heard = new Map<string, Set<string>>();
  const tell = (origin: Origin, refuse: Refuse, reason: Why, prompt: Unstarted) =>
    Effect.suspend(() => {
      const name = key(origin);
      const said = heard.get(name) ?? new Set();
      const words = reason._tag === "access" ? "access" : reason.why;
      if (prompt && said.has(words)) return Effect.void;
      heard.set(name, said.add(words));
      return refuse(reason);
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
    const { senders } = auth;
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
      request.human !== auth.owner ||
      auth.owner !== auth.payer ||
      !harnesses.has(request.harness)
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
      if (
        !current ||
        !Option.contains(current, sender) ||
        !(yield* sessions.mayUse(sender, origin))
      )
        return yield* deny();
    }
    const allowed = yield* ask;
    if (!Schema.is(Work)(allowed) || !same(allowed, work)) return yield* deny();
    // Last, since every no above is final.
    if (Option.isNone(live) && down) return yield* down;
    return { ...auth, project: project.id, harness: request.harness };
  });
  const may = (...input: Parameters<typeof access>) =>
    access(...input).pipe(
      Effect.catchTags({
        SummonRefused: deny,
        IdentityUnavailable: (e) => unavailable(e.reason),
      }),
    );
  const current = Effect.fnUntraced(function* (origin: Origin, action: Action, prompt: Unstarted) {
    const auth = yield* sessions.current(origin, action);
    // A step that runs again after a restart hands its prompt over before its process is up. It
    // would never be up if that stopped the step.
    const starting = prompt === "starting" ? away("the agent's process") : deny();
    const down = prompt === "queued" ? undefined : starting;
    return yield* may(origin, auth, down, host.authorize(origin, action, prompt)).pipe(
      Effect.tapErrorTag("NoSession", () => tell(origin, auth.refuse, { _tag: "access" }, prompt)),
      Effect.tap(() => Effect.sync(() => heard.get(key(origin))?.delete("access"))),
    );
  });
  /** A look starts nothing, so it asks who may and leaves the job's container alone. */
  const look = Effect.fnUntraced(
    function* (origin: Origin) {
      const auth = yield* sessions.current(origin, "state");
      yield* may(origin, auth, away("the agent's process"), host.look(origin));
      return origin.work;
    },
    // A read asks the book to keep nothing, so there is nothing to refuse.
    Effect.catchTag("AgentsRefused", Effect.die),
    hidden,
  );
  /** Who may, and whose home it is. It reads the book alone, so it holds while no container can start. */
  const allowed = Effect.fnUntraced(function* (
    origin: Origin,
    action: Action,
    prompt?: Unstarted,
    issue?: PreparedIssue,
  ) {
    const auth = yield* current(origin, action, prompt);
    const { refuse, senders, owner, harness } = auth;
    const refused = () => tell(origin, refuse, { _tag: "access" }, prompt);
    const request = issue?.entry.body.request;
    if (
      request?._tag === "prompt" &&
      request.script &&
      !Equal.equals(request.script.senders, senders)
    ) {
      yield* refused();
      return yield* deny();
    }
    const { start, work, caller } = origin;
    const input = host.open(origin);
    const { permissions } = input;
    const digest = yield* digestOf(origin);
    yield* bind(book, digest, { start, work, caller, owner, harness, permissions }, issue).pipe(
      Effect.tapErrorTag("NoSession", refused),
    );
    const folder = folderOf(digest);
    if (action === "accept" || action === "reopen") ready.set(key(origin), { ...input, folder });
    return { ...auth, folder };
  }, hidden);
  const verify = (origin: Origin, action: Action, issue?: PreparedIssue) =>
    allowed(origin, action, undefined, issue);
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
    const { folder, refuse } = yield* allowed(origin, action, prompt).pipe(
      later(prompt),
      Effect.catchTag("AgentsUnavailable", (error) =>
        error.reason._tag === "BadRow" ? deny() : Effect.die(error),
      ),
      Effect.mapError(deny),
    );
    if (action === "open" || action === "reopen") {
      const { start, work, caller } = origin;
      launches.set(folder, {
        origin: { start, work, caller },
        action,
        prompt,
        refuse,
      });
    }
    return origin.work;
  }, hidden);
  const callbacks: Turns<D, S> = {
    ...host,
    // A failure here is no answer, so the turn stays unknown and the private log says why.
    exited: (session) => homes.exited(session).pipe(Effect.orDie, hidden),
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
  for (const [name, { harness, signIn }] of harnesses) {
    /** The one place that starts anything. An open takes seconds, so who may is asked before it and after it. */
    const enter = Effect.fnUntraced(function* ({
      origin,
      action,
      prompt,
      refuse,
    }: NonNullable<ReturnType<typeof launches.get>>) {
      const { owner, project, harness: summoned } = yield* allowed(origin, action, prompt);
      if (summoned !== name) return yield* deny();
      const guest = yield* homes
        .start(origin, project, (home) =>
          signIn
            ? Effect.suspend(() => signIn(home, { origin, owner })).pipe(
                Effect.catchTag("ContainerRefused", ({ reason, rebuild }) =>
                  Effect.fail(
                    new Refused({
                      reason,
                      detail: "at the sign-in",
                      ...(rebuild ? { rebuild } : {}),
                    }),
                  ),
                ),
                Effect.catchDefect(() => Effect.die(new Error("the sign-in died"))),
              )
            : Effect.void,
        )
        .pipe(
          Effect.tapErrorTag("ContainerRefused", ({ reason }) =>
            tell(origin, refuse, { _tag: "separation", why: words[reason] }, prompt),
          ),
          Effect.tapErrorTag("NoSession", () => tell(origin, refuse, { _tag: "access" }, prompt)),
          // No harness ran, so a change of the settings that came first costs the job nothing.
          Effect.catchTag("NoSession", (error) =>
            action === "open" && !prompt ? Effect.die(error) : Effect.fail(error),
          ),
        );
      heard.delete(key(origin));
      yield* allowed(origin, action, prompt);
      return guest;
    });
    rows[name] = {
      ...(harness.cancels ? { cancels: harness.cancels } : {}),
      start: Effect.fnUntraced(
        function* (folder) {
          const entry = launches.get(folder);
          launches.delete(folder);
          if (!entry) return yield* deny();
          const { spawner } = yield* enter(entry).pipe(
            // An open that fails goes to the provider with its cause. A reopen answers its caller, so the cause stays here.
            later(entry.action === "open"),
            Effect.tapError((error) =>
              error._tag === "NoSession" ? Effect.void : host.failure(Cause.fail(error)),
            ),
          );
          return yield* harness
            .start(folder)
            .pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner));
        },
        Effect.mapError(() => new HarnessFailed({ operation: "start" })),
        hidden,
      ),
    };
  }
  return { callbacks, rows, verify, protect, home: homes.home, homes };
});
