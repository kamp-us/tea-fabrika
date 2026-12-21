// The values and generators the access grant laws share: a scene drawn from plain text and numbers, the asks, answers and proofs it makes (every
// class of the plan's Generators section), a stand-in proof key and its guard, a stand-in `give` that counts what it was handed, and a
// stand-in revoke that logs each run.
// `AccessGrantTest.test-support.ts` and this package's own laws both read them, so a host adapter passes the same laws as
// `/memory` does.
//
// A generator's reach is part of its law: `reachedGrants` names the classes, each read off the drawn world itself, so a class dropped from the
// generator fails the law that names it, loudly.
import {
  Arbitrary,
  Cause,
  Context,
  DateTime,
  Duration,
  Effect,
  Exit,
  Fiber,
  Redacted,
  Result,
  Schema,
} from "effect";
import { Base64, Base64Url, Hex } from "effect/encoding";
import { TestClock } from "effect/testing";

import * as AccessGrant from "./AccessGrant.ts";
import { between, path } from "./CodeHost.test-support.ts";
import * as Errors from "./Errors.ts";
import * as HostAccount from "./HostAccount.ts";
import type { RepositoryPath } from "./RepositoryPath.ts";

// ---------------------------------------------------------------------------------------------------------
// Pieces
// ---------------------------------------------------------------------------------------------------------

const pick = <const A extends ReadonlyArray<string>>(values: A): Arbitrary.Arbitrary<A[number]> =>
  Arbitrary.schema(Schema.Literals(values));

const text = (
  alphabet: ReadonlyArray<string>,
  minLength: number,
  maxLength: number,
): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(pick(alphabet), { minLength, maxLength }).pipe(
    Arbitrary.map((characters) => characters.join("")),
  );

const LOWER = [..."abcdefghijklmnopqrstuvwxyz"];

const UPPER = [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

const DIGITS = [..."0123456789"];

/** The marks of the account's name a law looks for in a span: no repository path, action or time holds either. */
const MARKS = ["«", "»"] as const;

/** A part of a repository path: a letter first, so it has a case to swap and is never `.` or `..`, then letters of both cases, digits, dots and dashes. */
const part: Arbitrary.Arbitrary<string> = Arbitrary.all([
  pick([...LOWER, ...UPPER]),
  text([...LOWER, ...UPPER, ...DIGITS, "-", ".", "_"], 0, 6),
]).pipe(Arbitrary.map(([first, rest]) => `${first}${rest}`));

const action: Arbitrary.Arbitrary<AccessGrant.Action> = Arbitrary.schema(AccessGrant.Action);

/** The texts of `codehost.grant.lasts` the laws draw. */
const LASTS_TEXTS = ["1 hour", "90 seconds", "2 days"] as const;

// ---------------------------------------------------------------------------------------------------------
// The scene: plain drawn text and numbers
// ---------------------------------------------------------------------------------------------------------

interface GrantScene {
  /** The parts of the asked repository path, two to four. */
  readonly parts: ReadonlyArray<string>;
  /** A part the asked path does not end with, for another repository of the same owner. */
  readonly other: string;
  /** The one action of (a). */
  readonly one: AccessGrant.Action;
  /** The actions of (b) before `comment` joins them, in any order with repeats. */
  readonly picks: ReadonlyArray<AccessGrant.Action>;
  /** Which asked action (n) leaves out and (nw) swaps, as an index into the ask. */
  readonly drop: number;
  /** Which action not asked (w) adds, as an index into the ones not asked. */
  readonly add: number;
  /** The start, in milliseconds from the epoch. */
  readonly start: number;
  /** The text of `codehost.grant.lasts`. */
  readonly lasts: (typeof LASTS_TEXTS)[number];
  /** The account a grant acts as. */
  readonly account: number;
  readonly name: string;
  /** How long a slow host takes to answer, in milliseconds. */
  readonly slow: number;
  /** The host's own number of the asked repository, and of (r1) another repository: (i). */
  readonly id: number;
  readonly siblingId: number;
}

/** One drawn scene: everything a grant world is made of. */
const sceneWith = (
  action: Arbitrary.Arbitrary<AccessGrant.Action>,
): Arbitrary.Arbitrary<GrantScene> =>
  Arbitrary.all({
    parts: Arbitrary.array(part, { minLength: 2, maxLength: 4 }),
    other: part,
    one: action,
    picks: Arbitrary.array(action, { minLength: 1, maxLength: 9 }),
    drop: between(0, 100),
    add: between(0, 100),
    start: between(1_600_000_000_000, 2_000_000_000_000),
    lasts: pick(LASTS_TEXTS),
    account: between(1_000_000, 9_999_999),
    name: text(LOWER, 1, 6),
    slow: between(1, 3_600_000),
    id: between(1, 2 ** 40),
    siblingId: between(1, 2 ** 40),
  }).pipe(
    // (b) is two to seven actions, `comment` among them.
    Arbitrary.filter((drawn) => {
      const distinct = new Set([...drawn.picks, "comment"]).size;

      return distinct >= 2 && distinct <= 7;
    }),
  );

export const grantScene = sceneWith(action);
export const legacyActions = AccessGrant.ACTIONS.filter((each) => each !== "putRepositoryVariable");
export const legacyGrantScene = sceneWith(pick(legacyActions));

// ---------------------------------------------------------------------------------------------------------
// The world
// ---------------------------------------------------------------------------------------------------------

/** One letter case swapped for the other in every letter, so the text differs and is the same path to a host that folds case. */
const swapCase = (value: string): string =>
  [...value]
    .map((character) =>
      character === character.toLowerCase() ? character.toUpperCase() : character.toLowerCase(),
    )
    .join("");

/** The actions not in a list, in the order of `ACTIONS`. */
export const notIn = (
  actions: ReadonlyArray<AccessGrant.Action>,
): ReadonlyArray<AccessGrant.Action> =>
  AccessGrant.ACTIONS.filter((each) => !actions.includes(each));

/** An ask's class: (a) one action, (b) two to seven with `comment` among them, drawn in any order with repeats, (c) all nine. */
export interface AskCase {
  readonly label: "(a)" | "(b)" | "(c)";
  /** The actions as drawn, before `ask` orders them. */
  readonly drawn: readonly [AccessGrant.Action, ...Array<AccessGrant.Action>];
  /** The actions `ask` must keep: no repeat, in the order of `ACTIONS`. */
  readonly actions: ReadonlyArray<AccessGrant.Action>;
}

export interface GrantWorld {
  readonly scene: GrantScene;
  readonly actions: ReadonlyArray<AccessGrant.Action>;
  readonly repository: RepositoryPath;
  /** (r1) another repository of the same owner. */
  readonly sibling: RepositoryPath;
  /** (r2) and (x2) the asked path in another letter case. */
  readonly folded: RepositoryPath;
  /** (i) the host's own number of the asked repository, the same in any letter case. */
  readonly id: AccessGrant.RepositoryId;
  /** (i) the host's own number of (r1), never the asked repository's. */
  readonly siblingId: AccessGrant.RepositoryId;
  readonly asks: { readonly a: AskCase; readonly b: AskCase; readonly c: AskCase };
  readonly start: DateTime.Utc;
  readonly lasts: Duration.Duration;
  readonly account: HostAccount.HostAccount;
}

const ordered = (actions: ReadonlyArray<AccessGrant.Action>): ReadonlyArray<AccessGrant.Action> =>
  AccessGrant.ACTIONS.filter((each) => actions.includes(each));

const askCase = (
  label: AskCase["label"],
  drawn: readonly [AccessGrant.Action, ...Array<AccessGrant.Action>],
): AskCase => ({ label, drawn, actions: ordered(drawn) });

export const grantWorld = (
  scene: GrantScene,
  actions: ReadonlyArray<AccessGrant.Action> = AccessGrant.ACTIONS,
): GrantWorld => {
  const repository = path(scene.parts.join("/"));
  const owner = scene.parts.slice(0, -1).join("/");
  const last = scene.parts.at(-1) ?? "";
  // Another repository in any letter case, as a host that folds case finds one.
  const other = scene.other.toLowerCase() === last.toLowerCase() ? `${scene.other}x` : scene.other;
  const id = Schema.decodeSync(AccessGrant.RepositoryId);

  return {
    scene,
    actions,
    repository,
    sibling: path(`${owner}/${other}`),
    folded: path(swapCase(repository)),
    id: id(scene.id),
    siblingId: id(scene.siblingId === scene.id ? scene.id + 1 : scene.siblingId),
    asks: {
      a: askCase("(a)", [scene.one]),
      b: askCase("(b)", ["comment", ...scene.picks]),
      c: askCase("(c)", ["putHostSettings", ...actions.toReversed(), ...scene.picks]),
    },
    start: DateTime.makeUnsafe(scene.start),
    lasts: Schema.decodeSync(Schema.DurationFromString)(scene.lasts),
    account: new HostAccount.HostAccount({
      id: HostAccount.AccountId.make(scene.account),
      name: `${MARKS[0]}${scene.name}${MARKS[1]}`,
    }),
  };
};

/** What a host gives for an ask, as the laws read it: the service's `gives`, or the identity of a host that gives any set exactly. */
export type GivesOf = (
  asked: ReadonlyArray<AccessGrant.Action>,
) => ReadonlyArray<AccessGrant.Action>;

const identity: GivesOf = (asked) => asked;

/**
 * The answers of each class, as the actions a host opens for an ask, with `g` what the host gives: (e) exactly `g(ask)`, (w) `g` of the ask and
 * one action outside `g(ask)`, (n) `g` of the ask less one asked action that `g` does not bring back, (n0) none, and (nw) one asked action
 * swapped for one not asked. The drawn indexes pick the action; (w) is undefined when `g(ask)` is all nine, (n) when no asked action can be
 * left out. With the identity, these are the plain classes: one more, one less.
 */
export const opened = (world: GrantWorld, ask: AskCase, g: GivesOf = identity) => {
  const given = g(ask.actions);
  const beyond = world.actions.filter((action) => !given.includes(action));
  const extra = beyond[world.scene.add % Math.max(beyond.length, 1)];
  const droppable = ask.actions
    .map((_, index) => ask.actions[(world.scene.drop + index) % ask.actions.length])
    .filter((each): each is AccessGrant.Action => each !== undefined)
    .filter((each) => !g(ask.actions.filter((other) => other !== each)).includes(each));
  const dropped = droppable[0];
  const without = (action: AccessGrant.Action | undefined) =>
    ask.actions.filter((each) => each !== action);

  return {
    e: given,
    w: extra === undefined ? undefined : ordered(g(ordered([...ask.actions, extra]))),
    n: ask.actions.length >= 2 && dropped !== undefined ? ordered(g(without(dropped))) : undefined,
    n0: [] as ReadonlyArray<AccessGrant.Action>,
    nw:
      extra === undefined
        ? undefined
        : ordered([...without(ask.actions[world.scene.drop % ask.actions.length]), extra]),
  };
};

/** Every subset of `ACTIONS`, all 512, each in the order of `ACTIONS`: a set small enough to walk whole. */
export const SUBSETS: ReadonlyArray<ReadonlyArray<AccessGrant.Action>> = Array.from(
  { length: 2 ** AccessGrant.ACTIONS.length },
  (_, mask) => AccessGrant.ACTIONS.filter((_, index) => (mask & (1 << index)) !== 0),
);

/** The pairs a coarse stand-in host cannot give apart, as GitHub cannot. */
const PAIRS: ReadonlyArray<readonly [AccessGrant.Action, AccessGrant.Action]> = [
  ["open", "close"],
  ["putRefRule", "putHostSettings"],
];

/** A coarse stand-in host's `gives`: the ask, and the other of each pair it holds one of. */
export const pairedGives: AccessGrant.Gives = (asked) =>
  Schema.decodeSync(AccessGrant.Actions)(
    ordered([
      ...asked,
      ...PAIRS.flatMap(([one, two]) =>
        asked.includes(one) || asked.includes(two) ? [one, two] : [],
      ),
    ]),
  );

/** The host times of (t0) to (t3) against `lasts`: zero, shorter, longer and equal. */
export const hostTimes = (
  world: GrantWorld,
): ReadonlyArray<readonly [label: string, time: Duration.Duration]> => [
  ["(t0) zero", Duration.zero],
  ["(t1) shorter", Duration.millis(Duration.toMillis(world.lasts) / 2)],
  ["(t2) longer", Duration.times(world.lasts, 2)],
  ["(t3) equal", world.lasts],
];

/** The proofs (p2) to (p5): another repository, another letter case, another type, a prefix and an extension. Each is a well-formed proof. */
export const wrongObjects = (
  world: GrantWorld,
): ReadonlyArray<readonly [label: string, object: string]> => {
  const asked = String(world.repository);

  return [
    ["(p2) another repository", AccessGrant.object(world.sibling)],
    ["(p3) another letter case", AccessGrant.object(world.folded)],
    ["(p4) another type", `secret:${asked}`],
    ["(p5) a prefix", `repository:${asked.slice(0, -1)}`],
    ["(p5) an extension", `repository:${asked}-x`],
  ];
};

/** The classes a world reaches, each read off the world itself. */
export const reachedGrants = (world: GrantWorld): string => {
  const { a, b, c } = world.asks;
  const reach: ReadonlyArray<readonly [string, boolean]> = [
    ["a", a.actions.length === 1],
    ["b", b.actions.length >= 2 && b.actions.length <= 7 && b.actions.includes("comment")],
    ["c", c.actions.length === world.actions.length && c.drawn.length > world.actions.length],
    ["w", opened(world, b).w !== undefined && opened(world, a).w !== undefined],
    ["n", (opened(world, b).n?.length ?? 0) === b.actions.length - 1],
    [
      "r",
      world.sibling.toLowerCase() !== world.repository.toLowerCase() &&
        world.folded !== world.repository,
    ],
    ["i", world.id !== world.siblingId],
    ["t", hostTimes(world).length === 4],
  ];

  return reach
    .filter(([, holds]) => holds)
    .map(([name]) => name)
    .join("");
};

export const GRANT_REACHED = "abcwnrit";

// ---------------------------------------------------------------------------------------------------------
// The stand-in proof and guard
// ---------------------------------------------------------------------------------------------------------

/** A stand-in for the app's proof key: a service whose value has an `object`, as a Permissions proof does. */
export class StandInProof extends Context.Service<StandInProof, AccessGrant.Proof>()(
  "@kalfa/codehost/test/StandInProof",
) {}

/** The stand-in guard: gives the proof key a proof for this object and these actions, as the app's guard gives one after its check. */
export const proven =
  (object: string, actions: ReadonlyArray<AccessGrant.Action>) =>
  <A, E, R>(effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, Exclude<R, StandInProof>> =>
    Effect.provideService(effect, StandInProof, { object, actions });

/** An ask of one class, with the stand-in key. */
export const askOf = (world: GrantWorld, each: AskCase): AccessGrant.Ask<StandInProof> =>
  AccessGrant.ask(world.repository, each.drawn, { proof: StandInProof });

/** A grant of this ask on the service, proven for its own object and every action the host gives for it, as a result: a failure is the law's to read. */
export const granted = (ask: AccessGrant.Ask<StandInProof>) =>
  Effect.result(
    AccessGrant.AccessGrants.use((grants) =>
      grants.grant(ask).pipe(proven(ask.object, grants.gives(ask.actions))),
    ),
  );

export const interruptGrant = Effect.fnUntraced(function* <A, E, R>(
  grant: Effect.Effect<A, E, R>,
  interruptAt: Duration.Duration,
  wait: Duration.Duration,
): Effect.fn.Return<Exit.Exit<A, E>, never, R> {
  const fiber = yield* Effect.forkChild(grant);
  yield* TestClock.adjust(interruptAt);
  // Forked: an interrupt the grant holds must not hold the test's clock with it.
  yield* Effect.forkChild(Fiber.interrupt(fiber));
  yield* TestClock.adjust(Duration.times(wait, 2));
  return yield* Fiber.await(fiber);
});

// ---------------------------------------------------------------------------------------------------------
// The stand-in adapter
// ---------------------------------------------------------------------------------------------------------

/** What a stand-in `give` was handed, in order. */
export interface GiveCalls {
  readonly asked: Array<AccessGrant.Asked>;
}

/** The secret of a stand-in's answer: marked, so a law finds it in any text. */
const SECRET = `${MARKS[0]}stand-in-secret${MARKS[1]}`;

/** The listed entries of (r1) to (r4) and the asked repository: each path with the host's own number, the asked path's in any letter case. */
export const listed = (world: GrantWorld) => ({
  repository: { path: world.repository, id: world.id },
  sibling: { path: world.sibling, id: world.siblingId },
  folded: { path: world.folded, id: world.id },
});

/** An answer of a stand-in host: the asked repository with its number, these actions, as this account, until this instant, ended by `revoke`. */
export const answerOf = (
  world: GrantWorld,
  actions: ReadonlyArray<AccessGrant.Action>,
  expires: DateTime.Utc,
  repositories: AccessGrant.Answer["repositories"] = [listed(world).repository],
  revoke: AccessGrant.Answer["revoke"] = Effect.void,
): AccessGrant.Answer => ({
  account: world.account,
  repositories,
  actions,
  expires,
  secret: Redacted.make(SECRET),
  revoke,
});

/** A stand-in revoke: writes `revoke` in the log each time it runs, then ends as `ends` does. */
export const countingRevoke = (
  log: Array<string>,
  ends: AccessGrant.Answer["revoke"] = Effect.void,
): AccessGrant.Answer["revoke"] =>
  Effect.suspend(() => {
    log.push("revoke");

    return ends;
  });

/** A day after the start: a host time no law's `lasts` reaches. */
export const later = (world: GrantWorld) => DateTime.addDuration(world.start, Duration.days(10));

/** The typed error a grant's exit failed with, or none. */
export const failureOf = (exit: Exit.Exit<AccessGrant.AccessGrant, Errors.GrantError>) =>
  Exit.isFailure(exit) ? Result.getOrUndefined(Cause.findError(exit.cause)) : undefined;

/** An answer as plain data, all of it but the secret and the revoke. */
export const plainAnswer = (answer: Omit<AccessGrant.Answer, "secret" | "revoke">) => ({
  account: [answer.account.id, answer.account.name],
  repositories: answer.repositories,
  actions: answer.actions,
  expires: DateTime.toEpochMillis(answer.expires),
});

/** A stand-in `give` that keeps what it was handed and answers with `answer`, handing it the core's `restore`. */
export const countingGive =
  (calls: GiveCalls, answer: AccessGrant.Give): AccessGrant.Give =>
  (asked, restore) =>
    Effect.suspend(() => {
      calls.asked.push(asked);

      return answer(asked, restore);
    });

/** The three troubles a host gives a grant, each made new. */
export const grantTroubles = (): ReadonlyArray<
  Errors.HostUnavailable | Errors.HostRefused | Errors.HostUnreadable
> => [
  new Errors.HostUnavailable({}),
  new Errors.HostRefused({ reason: "denied" }),
  new Errors.HostUnreadable({}),
];

/** Grant settings: the drawn `lasts` text and whether a grant may open more than asked. */
export const grantSettings = (world: GrantWorld, wider: boolean) => ({
  lasts: world.scene.lasts,
  wider,
});

/** The refused texts of `codehost.grant.lasts` (d2). */
export const REFUSED_LASTS: ReadonlyArray<readonly [label: string, value: unknown]> = [
  ["empty", ""],
  ["a word", "ten"],
  ["zero", "0 seconds"],
  ["below zero", "-1 hour"],
  ["infinity", "Infinity"],
  ["a number as text", "3600"],
  ["a number", 3600],
];

/** The accepted texts of `codehost.grant.lasts` (d1). */
export const ACCEPTED_LASTS: ReadonlyArray<string> = [
  ...LASTS_TEXTS,
  "500 millis",
  "10 minutes",
  "1 week",
];

// ---------------------------------------------------------------------------------------------------------
// Where a secret could show
// ---------------------------------------------------------------------------------------------------------

/** The forms a text is written in elsewhere: as it is, as JSON text holds it, in base64, in base64url, in hex, and percent-encoded. */
const forms = (text: string): ReadonlyArray<string> => [
  text,
  JSON.stringify(text).slice(1, -1),
  Base64.encode(text),
  Base64Url.encode(text),
  Hex.encode(text),
  encodeURIComponent(text),
];

/**
 * The base64 text a secret makes inside a longer text, at each of the three alignments a base64 writer meets it: the first and last groups are cut
 * off, since they mix the secret with what is around it, and what stays is the same wherever the secret sits.
 */
const inside = (text: string, encode: (input: string) => string): ReadonlyArray<string> =>
  [0, 1, 2].map((offset) => encode(`${"A".repeat(offset)}${text}`).slice(offset > 0 ? 4 : 0, -4));

/** Every text that shows a secret: its forms, and its base64 and base64url inside a longer text. */
export const secretNeedles = (secret: string): ReadonlyArray<string> =>
  [...forms(secret), ...inside(secret, Base64.encode), ...inside(secret, Base64Url.encode)].filter(
    (each) => each !== "",
  );
