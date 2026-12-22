/**
 * One person approves one request with a passkey, on a page this project serves.
 *
 * The service shows the request and hands the caller a proof. The caller checks that proof inside its own Ledger
 * transaction, against what it reads there, and the caller's answer is what the person sees. A request waits in memory
 * alone: after a restart `look` says `gone`, and the caller finds its saved answer or opens a new page.
 */
import {
  type HumanId,
  Presence,
  PresenceRefused,
  type Project,
  type ProjectId,
} from "@kalfa/identity";
import type { EntryId, Ledger } from "@kalfa/ledger";
import {
  Clock,
  Context,
  Deferred,
  Duration,
  Effect,
  Option,
  Result,
  Schema,
  type Scope,
} from "effect";
import { SecureRandom } from "effect/crypto";
import { Base64Url } from "effect/encoding";

import { endings, type Told, visible, type Words } from "./ApprovalWords.ts";
import { grantOfPasskey, members } from "./TreeLedger.ts";

/** What a person is asked to approve. The body names the project, and the asker's own request makes each signature fresh. */
export interface Approvable {
  readonly project: ProjectId;
  readonly request: EntryId;
}
/** The caller could not tell what its transaction saved. */
export class DecideFailed extends Schema.TaggedError<DecideFailed>()("DecideFailed", {
  cause: Schema.Redacted(Schema.Unknown),
}) {}
class ApprovalRefused extends Schema.TaggedError<ApprovalRefused>()("ApprovalRefused", {
  reason: Schema.Literals(["project", "conflict", "noPasskey", "invalid", "unavailable"]),
}) {}

/** A signed answer to one request. It holds no yes: only `check`, inside the caller's transaction, gives one. */
export interface Proof<A> {
  /** Pure and synchronous. Give it the value read again in the transaction, never the one from before the page opened. */
  readonly check: (project: Project, value: A) => Result.Result<Presence.Present, PresenceRefused>;
  /** Keep this with the row, so a reader can check it again. Nothing in it is for the caller to read. */
  readonly kept: Schema.Json;
}
export interface Ask<A extends Approvable, I extends Schema.Json, R> {
  /** The one person this link is for. */
  readonly human: HumanId;
  /** The exact row `decide` will write. Two people who approve the same thing name the same row. */
  readonly stream: string;
  readonly id: EntryId;
  readonly schema: Schema.Codec<A, I>;
  readonly value: A;
  readonly words: (value: A) => Words;
  /**
   * `proof.check` proves the person, and says nothing about the computer that asked. So in the same transaction the
   * caller must also check that this computer is still in the project.
   */
  readonly decide: (proof: Proof<A>) => Effect.Effect<R, DecideFailed>;
  readonly result: (answer: R) => Told;
}
export interface Opened {
  readonly link: string;
  readonly code: string;
  /** When nobody can answer any more, in milliseconds since 1970. */
  readonly until: number;
  /** When each passkey the page accepts was added, by the Ledger's own clock. */
  readonly added: readonly number[];
}
type Over = { readonly told: Told };
type State =
  | { readonly _tag: "waiting" }
  | ({ readonly _tag: "done" } & Over)
  | ({ readonly _tag: "declined" } & Over)
  | ({ readonly _tag: "closed" } & Over)
  | ({ readonly _tag: "expired" } & Over)
  | ({ readonly _tag: "unknown" } & Over)
  | { readonly _tag: "gone" };
export type End = Exclude<State, { readonly _tag: "waiting" | "gone" }>;

class Approvals extends Context.Service<
  Approvals,
  {
    readonly open: <A extends Approvable, I extends Schema.Json, R>(
      ask: Ask<A, I, R>,
    ) => Effect.Effect<Opened, ApprovalRefused>;
    readonly look: (human: HumanId, request: EntryId) => Effect.Effect<State>;
  }
>()("@kalfa/os/Approvals") {}

/** What one page shows. Every field is data for the page's own script. */
export type View = { readonly name: string; readonly rpId: string } & (
  | ({
      readonly kind: "approve";
      readonly code: string;
      readonly added: readonly number[];
      readonly stream: string;
      readonly id: string;
      readonly body: string;
      readonly credentials: readonly string[];
    } & Words)
  | {
      readonly kind: "add";
      readonly challenge: string;
      readonly user: { readonly id: string; readonly name: string };
    }
);
type Nothing = { readonly _tag: "nothing" };
type Shown = { readonly _tag: "view"; readonly view: View };
/** What a browser may do with a link or with the secret its tab holds. */
export interface Pages {
  /** Trades a link for a tab's secret, once. */
  readonly claim: (
    link: string,
  ) => Effect.Effect<
    (Shown & { readonly tab: string }) | { readonly _tag: "used" } | End | Nothing
  >;
  readonly view: (tab: string) => Effect.Effect<Shown | End | Nothing>;
  /** Says the page is open for as long as the scope lives, and gives how the request ended. */
  readonly stay: (tab: string) => Effect.Effect<Effect.Effect<End>, void, Scope.Scope>;
  /** Hands over what the browser signed. A second answer gets the first one's end. */
  readonly answer: (
    tab: string,
    payload: Schema.Json,
  ) => Effect.Effect<End | Nothing | { readonly _tag: "invalid" }>;
  readonly decline: (tab: string) => Effect.Effect<End | Nothing>;
}

export interface Options {
  /** The only place that knows an address. */
  readonly policy: Presence.Policy;
  readonly project: ProjectId;
  /** The project's name, as people read it. */
  readonly name: string;
  readonly ledger: Ledger["Service"];
  readonly wait: Duration.Duration;
  /** How long a closed page may take to come back, so a reload survives. */
  readonly grace: Duration.Duration;
}
/** Every passkey one person ever added, with the Ledger's own time for it, and whether it is still in. */
export const passkeysOf = (
  { project, entries }: Result.Result.Success<ReturnType<typeof members>>,
  human: HumanId,
) =>
  project.keys.flatMap((key) => {
    if (key.kind !== "passkey" || key.human !== human) return [];
    const granted = entries.find(
      ({ type, body }) => type === "granted" && Option.contains(grantOfPasskey(body), key.id),
    );
    return granted
      ? [
          {
            key: key.id,
            credential: key.passkey.credential,
            in: key.state._tag === "in",
            added: granted.arrivedAt,
          },
        ]
      : [];
  });

// Without the letters and digits a person may confuse, so no code can spell a word with an I or an O.
const alphabet = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ";
const codeOf = (bytes: Uint8Array) => {
  const text = Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
  return text.slice(0, 3) + "-" + text.slice(3);
};

/** One page and what its answer does. An approval and a new passkey are both one of these. */
interface Request {
  readonly human: HumanId;
  readonly request: EntryId;
  readonly stream: string;
  readonly id: EntryId;
  /** What a second open of the same request must repeat exactly. */
  readonly body: string;
  readonly view: (code: string) => View;
  readonly added: readonly number[];
  readonly endings: ReturnType<typeof endings>;
  /** Reads what the browser sent, or gives nothing for a body that is no answer at all. */
  readonly act: (
    payload: Schema.Json,
    code: string,
  ) => Option.Option<Effect.Effect<Told, DecideFailed>>;
}
interface Entry {
  readonly ask: Request;
  readonly key: string;
  readonly opened: Opened;
  readonly secret: string;
  readonly view: View;
  readonly ended: Deferred.Deferred<End>;
  phase: "waiting" | "open" | "checking" | "ended";
  end?: End;
  tab?: string;
  /** Pages open now. The count of changes tells a grace timer that a page came back. */
  pages: number;
  changes: number;
}

/**
 * Every page this project has open. Each move is one synchronous step, so two events never both end a request: the
 * first one wins and the other reads its end.
 */
const makePages = Effect.fnUntraced(function* ({
  policy,
  wait,
  grace,
}: Pick<Options, "policy" | "wait" | "grace">) {
  const scope = yield* Effect.scope;
  const random = yield* SecureRandom.SecureRandom;
  const secret = Effect.map(random.randomBytes(32), Base64Url.encode);
  const entries = new Map<string, Entry>();
  const keyOf = (human: HumanId, request: EntryId) => JSON.stringify([human, request]);
  const finish = (entry: Entry, end: End) =>
    Effect.suspend(() => {
      if (entry.phase === "ended") return Effect.void;
      entry.phase = "ended";
      entry.end = end;
      return Deferred.succeed(entry.ended, end).pipe(
        Effect.withSpan("os.approval.end", {
          attributes: { stream: entry.ask.stream, id: entry.ask.id, outcome: end._tag },
        }),
      );
    });
  /** Ends a request nobody answered. One that is being checked keeps its caller's answer, however late. */
  const stop = (entry: Entry, how: "declined" | "closed" | "expired") =>
    Effect.suspend(() =>
      entry.phase === "waiting" || entry.phase === "open"
        ? finish(entry, { _tag: how, told: entry.ask.endings[how] })
        : Effect.void,
    );
  const left = (entry: Entry) => {
    const { changes } = entry;
    return Effect.sleep(grace).pipe(
      Effect.andThen(
        Effect.suspend(() => (entry.changes === changes ? stop(entry, "closed") : Effect.void)),
      ),
      Effect.forkIn(scope),
    );
  };
  const byTab = (tab: string) => Array.from(entries.values()).find((entry) => entry.tab === tab);
  const nothing = { _tag: "nothing" } as const;

  const open = Effect.fnUntraced(function* (ask: Request) {
    const key = keyOf(ask.human, ask.request);
    const link = yield* secret;
    const code = codeOf(yield* random.randomBytes(6));
    const until = (yield* Clock.currentTimeMillis) + Duration.toMillis(wait);
    const prior = entries.get(key);
    // A caller that could not tell asks again. By then it has looked for its saved answer.
    if (prior && prior.end?._tag !== "unknown")
      return prior.ask.stream === ask.stream &&
        prior.ask.id === ask.id &&
        prior.ask.body === ask.body
        ? prior.opened
        : yield* new ApprovalRefused({ reason: "conflict" });
    const entry: Entry = {
      ask,
      key,
      secret: link,
      view: ask.view(code),
      opened: { link: `${policy.origin}/approve#${link}`, code, until, added: ask.added },
      ended: Deferred.makeUnsafe(),
      phase: "waiting",
      pages: 0,
      changes: 0,
    };
    const older = Array.from(entries.values()).filter(
      (each) =>
        each.ask.human === ask.human && each.ask.stream === ask.stream && each.ask.id === ask.id,
    );
    entries.set(key, entry);
    for (const each of older) yield* stop(each, "closed");
    yield* Effect.sleep(wait).pipe(
      Effect.andThen(stop(entry, "expired")),
      Effect.andThen(Deferred.await(entry.ended)),
      // The command and an open page still ask for the end for a while.
      Effect.andThen(Effect.sleep(wait)),
      Effect.andThen(
        Effect.sync(() => {
          if (entries.get(key) === entry) entries.delete(key);
        }),
      ),
      Effect.forkIn(scope),
    );
    return entry.opened;
  });
  const look = (human: HumanId, request: EntryId) =>
    Effect.sync((): State => {
      const entry = entries.get(keyOf(human, request));
      return entry ? (entry.end ?? { _tag: "waiting" }) : { _tag: "gone" };
    });
  const pages: Pages = {
    claim: Effect.fnUntraced(function* (link) {
      const tab = yield* secret;
      const entry = Array.from(entries.values()).find((each) => each.secret === link);
      if (!entry) return nothing;
      if (entry.phase !== "waiting")
        return entry.tab === undefined && entry.end ? entry.end : ({ _tag: "used" } as const);
      entry.phase = "open";
      entry.tab = tab;
      yield* left(entry);
      return { _tag: "view", tab, view: entry.view } as const;
    }),
    view: (tab) =>
      Effect.sync(() => {
        const entry = byTab(tab);
        return entry ? (entry.end ?? ({ _tag: "view", view: entry.view } as const)) : nothing;
      }),
    stay: (tab) =>
      Effect.acquireRelease(
        Effect.suspend(() => {
          const entry = byTab(tab);
          if (!entry) return Effect.fail(undefined);
          entry.pages++;
          entry.changes++;
          return Effect.succeed(entry);
        }),
        (entry) =>
          Effect.suspend(() => {
            entry.pages--;
            entry.changes++;
            return entry.pages ? Effect.void : left(entry);
          }),
      ).pipe(Effect.map((entry) => Deferred.await(entry.ended))),
    answer: (tab, payload) =>
      Effect.suspend((): ReturnType<Pages["answer"]> => {
        const entry = byTab(tab);
        if (!entry) return Effect.succeed(nothing);
        if (entry.end) return Effect.succeed(entry.end);
        if (entry.phase !== "open") return Deferred.await(entry.ended);
        const act = entry.ask.act(payload, entry.opened.code);
        if (Option.isNone(act)) return Effect.succeed({ _tag: "invalid" } as const);
        entry.phase = "checking";
        // It runs beside the page's request: a browser that leaves now can't stop the caller's transaction.
        return act.value.pipe(
          Effect.matchCause({
            onSuccess: (told): End => ({ _tag: "done", told }),
            onFailure: (): End => ({ _tag: "unknown", told: entry.ask.endings.unknown }),
          }),
          Effect.flatMap((end) => finish(entry, end)),
          Effect.forkIn(scope),
          Effect.andThen(Deferred.await(entry.ended)),
        );
      }),
    decline: (tab) =>
      Effect.suspend((): ReturnType<Pages["decline"]> => {
        const entry = byTab(tab);
        return entry
          ? stop(entry, "declined").pipe(Effect.andThen(Deferred.await(entry.ended)))
          : Effect.succeed(nothing);
      }),
  };
  return { open, look, pages };
}, Effect.provide(SecureRandom.layerWebCrypto));

/** A caller's own words, as a page and a terminal may show them. */
const shown = <T extends Words>({ title, lines, ...rest }: T) => ({
  ...rest,
  title: visible(title),
  lines: lines.map(visible),
});
const decode = Schema.decodeUnknownOption(Presence.Assertion, { onExcessProperty: "error" });
/** What a row keeps of its proof. A reader needs nothing else to check the row again. */
const Kept = Schema.Struct({ policy: Presence.Policy, assertion: Presence.Assertion });

/** The service for one project. A host with no address never makes one. */
export const approvals = Effect.fnUntraced(function* (options: Options) {
  const { policy, project, ledger } = options;
  const name = visible(options.name);
  const { open, look, pages } = yield* makePages(options);
  const service = Approvals.of({
    look,
    open: Effect.fnUntraced(function* <A extends Approvable, I extends Schema.Json, R>(
      ask: Ask<A, I, R>,
    ) {
      const { human, stream, id, schema, value } = ask;
      if (value.project !== project) return yield* new ApprovalRefused({ reason: "project" });
      const message = Presence.message(policy, stream, id, schema, value);
      if (Result.isFailure(message)) return yield* new ApprovalRefused({ reason: "invalid" });
      const { body } = message.success;
      const read = yield* ledger
        .transaction((tx) => members(tx))
        .pipe(
          Effect.flatMap(Effect.fromResult),
          Effect.mapError(() => new ApprovalRefused({ reason: "unavailable" })),
        );
      const held = passkeysOf(read, human).filter((key) => key.in);
      if (!held.length) return yield* new ApprovalRefused({ reason: "noPasskey" });
      const added = held.map((key) => key.added);
      const words = ask.words(value);
      const proof = (assertion: Presence.Assertion): Proof<A> => ({
        check: (now, value) =>
          Presence.message(policy, stream, id, schema, value).pipe(
            Result.flatMap((message) => Presence.check(now, assertion, message)),
            Result.filterOrFail(
              (present) => present.human === human,
              () => new PresenceRefused({}),
            ),
          ),
        kept: Schema.encodeSync(Kept)({ policy, assertion }),
      });
      return yield* open({
        human,
        request: value.request,
        stream,
        id,
        body,
        added,
        endings: endings(true, Duration.toMillis(options.wait)),
        view: (code) => ({
          kind: "approve",
          name,
          rpId: policy.rpId,
          ...shown(words),
          code,
          added,
          stream,
          id,
          body,
          credentials: held.map((key) => key.credential),
        }),
        act: (payload) =>
          Option.map(decode(payload), (assertion) =>
            Effect.map(ask.decide(proof(assertion)), (answer) => {
              const { page, line } = ask.result(answer);
              return { page: shown(page), line: visible(line) };
            }),
          ),
      });
    }),
  });
  return { service, pages, open, look };
});
