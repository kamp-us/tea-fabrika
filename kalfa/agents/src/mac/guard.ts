import { Refused } from "@kalfa/container";
import type { HumanId } from "@kalfa/identity";
import { type Ledger, Unreachable } from "@kalfa/ledger";
import type { Program } from "@kalfa/program";
import { Cause, Effect, Equal, Redacted, Schema, type Scope } from "effect";
import { ChildProcessSpawner } from "effect/process";

import { Agents } from "../Agents.ts";
import { check, type NotForChat, WORK } from "../internal/chat.ts";
import { fixed, type Row, type Streams } from "../internal/client.ts";
import { type AgentsUnavailable, unavailable } from "../ledger/history.ts";
import { Work } from "../program/agent.ts";
import type { makeTurns } from "../program/host.ts";
import { makeOneOpen, type OneOpen } from "../program/oneOpen.ts";
import { key, type Origin, type PreparedIssue, type Requested } from "../program/work.ts";
import { type Harness, HarnessFailed, NoSession } from "../values.ts";
import { bind, digestOf } from "./binding.ts";
import { folderOf, type Homes, makeHomes, type SessionHome, type Start } from "./homes.ts";
import {
  access,
  type Allowed,
  type Ask,
  type Asked,
  type MayUse,
  type People,
  type ProjectSide,
} from "./project.ts";
import { type Sentence, words } from "./words.ts";

type Turns<D extends Program.Declaration, S> = Parameters<typeof makeTurns<D, S>>[1];
/** What `makeTurns` needs, without the two answers a session home gives: its folder, and whether a session's work ended. */
export type Host<D extends Program.Declaration, S> = Omit<Turns<D, S>, "exited" | "open"> & {
  readonly open: (origin: Requested) => Omit<ReturnType<Turns<D, S>["open"]>, "folder">;
};
type Action = Parameters<Turns<Program.Declaration, unknown>["authorize"]>[1];
type Unstarted = Parameters<Turns<Program.Declaration, unknown>["authorize"]>[2];
type Why = { readonly _tag: "access" } | { readonly _tag: "separation"; readonly why: Sentence };
type Refuse<E = never> = (reason: Why) => Effect.Effect<void, E>;
/** What this computer gives a session: its container, its files and its harness. */
export interface Local extends Homes {
  /** By the name a summon gives. A harness runs in the home, so it can set no environment variable for its program. */
  readonly harnesses: Readonly<
    Record<
      string,
      | {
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
          readonly chat?: never;
        }
      /**
       * Claude Code for a chat. It starts in the reviewed image alone, by one line, so there is nothing else to give. A home
       * that it started in takes no other harness, and no other image opens it.
       */
      | { readonly chat: true; readonly harness?: never; readonly signIn?: never }
    >
  >;
  /**
   * For one disposable trial with inert files alone: every agent in one container, and one conversation open at a time. The next one
   * waits, and starts by itself about a minute after the last answer of the one before. Only chats start then, `finish` removes nothing,
   * and the project must be a new one. Left out, each job has a container of its own.
   */
  readonly oneOpen?: OneOpen;
}
export interface Sessions extends Omit<Local, "oneOpen"> {
  /** Read the signed receiver's request and contributors independently of the proposal. */
  readonly current: (
    origin: Origin,
    action: Action,
  ) => Asked<
    People & {
      /** Bound by the receiver to this authenticated asker's private channel. `why` is a whole sentence for that person. */
      readonly refuse: Refuse;
    }
  >;
  readonly mayUse: MayUse;
}
/** Asks the project about one request. A failure of the outer answer has nobody to tell. The inner one is told through `refuse`. */
type Authority<E> = (ask: Ask) => Asked<{
  readonly refuse: Refuse<E>;
  readonly allowed: Asked<Allowed>;
}>;
const same = Schema.toEquivalence(Work);
/** The request without what it was issued under. */
const plain = ({ start, work, caller }: Origin): Origin => ({ start, work, caller });
const deny = () => new NoSession();
/** It may be there at the next look. */
const away = (what: string) => unavailable(new Unreachable({ cause: Redacted.make(what) }));
/** Only who may refuses a request that never started. After any other failure it waits. */
const later =
  (prompt: Unstarted | boolean) =>
  <A, E extends { readonly _tag: string }, R>(check: Effect.Effect<A, E, R>) =>
    check.pipe(
      Effect.catch((error) =>
        prompt && error._tag !== "NoSession" ? Effect.die(error) : Effect.fail(error),
      ),
    );
const hidden = Effect.withTracerEnabled(false);
const wordsFor = ({ part }: NotForChat) => (part === "home" ? words.taken : words.chat);
/** The check, with the project in this process. */
export const guard = Effect.fnUntraced(function* <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
  sessions: Sessions,
) {
  const may = yield* access((...asked) => sessions.mayUse(...asked));
  return yield* guardOver(book, host, sessions, ({ origin, action }) =>
    Effect.map(sessions.current(origin, action), ({ refuse, ...people }) => ({
      refuse,
      allowed: may(origin, people),
    })),
  );
});
/** The check, with the project in another process. It is told only why this computer started no container. It knows its own no by
 * itself. A no that is made here is not told to it: a harness that is signed out or not in the settings, the host's own
 * `authorize`, a home of someone else. Its person then hears only that the step was refused. */
export const guardApart = <D extends Program.Declaration, S>(
  book: Ledger["Service"],
  host: Host<D, S>,
  local: Local,
  project: Pick<ProjectSide, "allowed" | "refuse">,
) =>
  guardOver(book, host, local, (ask) =>
    Effect.succeed({
      refuse: (reason: Why) =>
        reason._tag === "separation" && ask.reference !== null
          ? project.refuse({ reference: ask.reference, why: reason.why })
          : Effect.void,
      allowed: project.allowed(ask),
    }),
  );
const guardOver = Effect.fnUntraced(function* <D extends Program.Declaration, S, E>(
  book: Ledger["Service"],
  host: Host<D, S>,
  local: Local,
  ask: Authority<E>,
) {
  const harnesses = new Map(Object.entries(local.harnesses));
  const no = yield* check(local.spec.image).pipe(
    Effect.as(undefined),
    Effect.catchTag("NotForChat", Effect.succeed),
  );
  const homes = yield* makeHomes(book, local, {
    unreviewed: no,
    chats: (name) => harnesses.get(name)?.chat === true,
    failure: host.failure,
    one: local.oneOpen?.name,
  });
  const place = local.oneOpen && (yield* makeOneOpen(local.oneOpen));
  const ready = new Map<string, ReturnType<Turns<D, S>["open"]>>();
  const launches = new Map<
    string,
    { origin: Requested; action: "open" | "reopen"; prompt: Unstarted; refuse: Refuse<E> }
  >();
  /** What each job's person has heard. A prompt that waits is asked for every few seconds, and does not say the same again
   * until the check has passed. */
  const heard = new Map<string, Set<string>>();
  const tell = (origin: Origin, refuse: Refuse<E>, reason: Why, prompt: Unstarted) =>
    Effect.suspend(() => {
      const name = key(origin);
      const said = heard.get(name) ?? new Set();
      const words = reason._tag === "access" ? "access" : reason.why;
      if (prompt && said.has(words)) return Effect.void;
      heard.set(name, said.add(words));
      // One that did not arrive was not heard, so the next look says it again.
      return refuse(reason).pipe(
        Effect.catch((error) => {
          said.delete(words);
          return host.failure(Cause.fail(error));
        }),
      );
    });
  /** Who may, and that this computer still has the harness and the work. It tells nobody. */
  const may = Effect.fnUntraced(function* (
    { work }: Origin,
    people: Asked<Allowed>,
    /** What to say while the agent's process is not up, if that matters. */
    down: NoSession | AgentsUnavailable | undefined,
    here: Asked<typeof Work.Type>,
  ) {
    const allowed = yield* people;
    if (!harnesses.has(allowed.harness)) return yield* deny();
    const current = yield* here;
    if (!Schema.is(Work)(current) || !same(current, work)) return yield* deny();
    // Last, since every no above is final.
    if (!allowed.up && down) return yield* down;
    return allowed;
  });
  const current = Effect.fnUntraced(function* (
    origin: Requested,
    action: Action,
    prompt: Unstarted,
  ) {
    const { reference } = origin;
    const { refuse, allowed } = yield* ask({ origin: plain(origin), reference, action });
    // A step that runs again after a restart hands its prompt over, or takes its answer, before its
    // process is up. It would never be up if that stopped the step.
    const down =
      prompt === "queued" || prompt === "taking"
        ? undefined
        : prompt
          ? away("the agent's process")
          : deny();
    const auth = yield* may(origin, allowed, down, host.authorize(origin, action, prompt)).pipe(
      Effect.tapErrorTag("NoSession", () => tell(origin, refuse, { _tag: "access" }, prompt)),
      Effect.tap(() => Effect.sync(() => heard.get(key(origin))?.delete("access"))),
    );
    return { ...auth, refuse };
  });
  /** A look starts nothing, so it asks who may and leaves the job's container alone. */
  const look = Effect.fnUntraced(function* (origin: Requested) {
    const { reference } = origin;
    const { allowed } = yield* ask({ origin: plain(origin), reference, action: "state" });
    yield* may(origin, allowed, away("the agent's process"), host.look(origin));
    return origin.work;
  }, hidden);
  /** Who may, and whose home it is. It reads the book alone, so it holds while no container can start. */
  const allowed = Effect.fnUntraced(function* (
    origin: Requested,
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
  const verify = (origin: Requested, action: Action, issue?: PreparedIssue, as?: Unstarted) =>
    allowed(origin, action, as, issue);
  const authorize = Effect.fnUntraced(function* (
    origin: Requested,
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
    if (action === "open" || action === "reopen")
      launches.set(folder, { origin, action, prompt, refuse });
    return origin.work;
  }, hidden);
  const callbacks: Turns<D, S> = {
    ...host,
    // A failure here is no answer, so the turn stays unknown and the private log says why.
    exited: (session) =>
      homes.exited(session).pipe(
        // Said here, at each look: whoever asks for the look says a failure once, and another may have been said already.
        Effect.tapErrorTag("NotStopped", (error) => host.failure(Cause.fail(error))),
        Effect.orDie,
        hidden,
      ),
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
              // `ready` is the job's, so the check of this very request is asked of the host.
              ok ? host.open(origin).caller.check(sender, action) : Effect.succeed(false),
            ),
        },
      };
    },
  };
  // Capture the receiver before start consumes its authorization. A delayed
  // sign-out can arrive after another asker has already opened a session.
  const signedOut = (folder: string) => {
    const entry = launches.get(folder);
    return () =>
      entry
        ? entry
            .refuse({ _tag: "access" })
            .pipe(Effect.catch((error) => host.failure(Cause.fail(error))))
        : Effect.void;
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
  const rows: Record<string, Row> = Object.create(null);
  type Begin = (folder: string) => Effect.Effect<Streams, HarnessFailed, Scope.Scope>;
  /** A chat has no other way in than its check: only that gives something to start. */
  const chat: Start<Begin> = {
    chat: true,
    admit: Effect.map(
      check(local.spec.image),
      (look) => (guest) => Effect.map(look(guest), (ready) => () => ready.start),
    ),
    signIn: () => Effect.void,
  };
  for (const [name, row] of harnesses) {
    // The types let no row be both. One that is anyway gets the check.
    const { harness, signIn } = row.chat ? {} : row;
    /** The one place that starts anything. An open takes seconds, so who may is asked before it and after it. */
    const enter = Effect.fnUntraced(function* ({
      origin,
      action,
      prompt,
      refuse,
    }: NonNullable<ReturnType<typeof launches.get>>) {
      const { owner, project, harness: summoned } = yield* allowed(origin, action, prompt);
      if (summoned !== name) return yield* deny();
      const who = plain(origin);
      const given = (one: Harness): Start<Begin> => ({
        chat: false,
        admit: Effect.succeed(({ spawner }) =>
          Effect.succeed((folder) =>
            one
              .start(folder)
              .pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner)),
          ),
        ),
        signIn: (home) =>
          signIn
            ? Effect.suspend(() => signIn(home, { origin: who, owner })).pipe(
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
      });
      const begin = yield* homes.start(who, project, harness ? given(harness) : chat).pipe(
        Effect.tapErrorTag("ContainerRefused", ({ reason }) =>
          tell(origin, refuse, { _tag: "separation", why: words[reason] }, prompt),
        ),
        Effect.tapErrorTag("NotForChat", (no) =>
          tell(origin, refuse, { _tag: "separation", why: wordsFor(no) }, prompt),
        ),
        // The person hears the first no. That nobody saw the stop is for the computer's person alone.
        Effect.tapErrorTag("NotStopped", ({ first }) => {
          const why = first._tag === "NotForChat" ? wordsFor(first) : words[first.reason];
          return tell(origin, refuse, { _tag: "separation", why }, prompt);
        }),
        Effect.tapErrorTag("NoSession", () => tell(origin, refuse, { _tag: "access" }, prompt)),
        // No harness ran, so a change of the settings that came first costs the job nothing.
        Effect.catchTag("NoSession", (error) =>
          action === "open" && prompt !== "starting" ? Effect.die(error) : Effect.fail(error),
        ),
      );
      heard.delete(key(origin));
      yield* allowed(origin, action, prompt);
      return begin;
    });
    rows[name] = {
      ...(harness?.cancels ? { cancels: harness.cancels } : {}),
      ...(harness ? {} : { [fixed]: WORK }),
      start: Effect.fnUntraced(
        function* (folder) {
          const entry = launches.get(folder);
          launches.delete(folder);
          if (!entry) return yield* deny();
          const waits = entry.action === "open" || entry.prompt;
          const begin = yield* enter(entry).pipe(
            // One for a request that waits goes to the provider with its cause, is tried again quietly, and a quiet try
            // reports only where the kind of its wait changes. A no by the image is of the same kind as "the agent is not up
            // yet", so it is reported here, before the wait. A `reopen` answers its caller, so its cause stays here.
            Effect.tapError((error) =>
              error._tag === "NotForChat" ||
              error._tag === "NotStopped" ||
              (!waits && error._tag !== "NoSession")
                ? host.failure(Cause.fail(error))
                : Effect.void,
            ),
            later(waits),
          );
          return yield* begin(folder);
        },
        Effect.mapError(() => new HarnessFailed({ operation: "start" })),
        hidden,
      ),
    };
  }
  return {
    callbacks,
    rows,
    verify: (...asked: Parameters<typeof verify>) => Effect.asVoid(verify(...asked)),
    protect,
    home: homes.home,
    homes,
    place,
  };
});
