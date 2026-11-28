// What the laws of `@kalfa/identity` share: the keys a test makes from drawn bytes, the stand-in signers, the changes each law signs, a small model of
// what a project must answer, the history walker that reads the model it folds, the project fixture the class laws probe, and the watchers a leak
// law needs. Every generator is an Effect `Arbitrary`, so the package needs no `fast-check`.
//
// The model here is a plain list of keys and an `if` for each reason the plan lists, written from the plan's check order, not from the product. A
// body is written here too, with `JSON.stringify` in the schema's field order, so a law that signs a body never leans on the product's own `text`.
import { inspect } from "node:util";
import { ed25519 } from "@noble/curves/ed25519.js";
import { Arbitrary, Cause, Effect, Exit, Logger, Predicate, References, Result, Schema, Tracer } from "effect";
import { Base64, Base64Url } from "effect/encoding";
import * as Change from "./Change.ts";
import type { ChangeRefused, Reason } from "./Errors.ts";
import * as Ids from "./Ids.ts";
import { type Key, type Kind, Origin, State } from "./Key.ts";
import { Project } from "./Project.ts";
import * as Signed from "./Signed.ts";

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 211000;

// ---- the small tools the generators are built from

/** A whole number from `minimum` to `maximum`. */
export const between = (minimum: number, maximum: number): Arbitrary.Arbitrary<number> =>
  Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum, maximum })));

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

/** `length` bytes. */
export const bytes = (length: number): Arbitrary.Arbitrary<Uint8Array> =>
  Arbitrary.array(between(0, 255), { minLength: length, maxLength: length }).pipe(
    Arbitrary.map((drawn) => Uint8Array.from(drawn)),
  );

const LETTERS = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_"];

/** Between `minLength` and `maxLength` characters of an id: letters, digits, `-` and `_`. */
export const idText = (minLength: number, maxLength: number): Arbitrary.Arbitrary<string> =>
  Arbitrary.array(between(0, LETTERS.length - 1), { minLength, maxLength }).pipe(
    Arbitrary.map((drawn) => drawn.map((index) => LETTERS[index]).join("")),
  );

const encoder = new TextEncoder();

/** The UTF-8 bytes of a text. */
export const utf8 = (text: string): Uint8Array => encoder.encode(text);

// ---- keys, from drawn bytes

/** A key a test holds: the id a project knows it by, and the Signer a client would hand over. `secret` is in plain sight on purpose: a leak law sees it if code carries the Signer. */
interface Pair extends Signed.Signer<never, never> {
  readonly secret: Uint8Array;
}

/** The pair of one 32-byte seed. */
export const makePair = (seed: Uint8Array): Pair => ({
  key: Ids.fromPublicKey(ed25519.getPublicKey(seed)),
  secret: seed,
  sign: (message) => Effect.sync(() => ed25519.sign(message, seed)),
});

/** The key of each number, made once from a drawn salt: two numbers never give one key. */
type World = (n: number) => Pair;

const makeWorld = (salt: Uint8Array): World => {
  const made = new Map<number, Pair>();

  return (n) => {
    const known = made.get(n);

    if (known !== undefined) {
      return known;
    }

    const seed = Uint8Array.from(salt);
    seed[0] = n % 256;
    seed[1] = Math.floor(n / 256) % 256;

    const pair = makePair(seed);
    made.set(n, pair);

    return pair;
  };
};

// ---- the scene: what every law draws once

/** What a law draws once: a salt for its keys, two project ids, a human id and the numbers a walker picks its moves from. */
export const sceneTexture = Arbitrary.all({
  salt: bytes(32),
  project: idText(0, 30),
  other: idText(0, 30),
  human: idText(0, 30),
  picks: Arbitrary.array(between(0, 1_000_000), { minLength: 300, maxLength: 300 }),
});

export type Scene = Drawn<typeof sceneTexture>;

/** A scene no draw made, for a law that is a scenario: every key comes from `byte` repeated. */
export const fixedScene = (byte: number): Scene => ({
  salt: new Uint8Array(32).fill(byte),
  project: "",
  other: "",
  human: "",
  picks: [0],
});

/** The ids and keys of one scene. The two project ids start with different letters, so they never meet. */
interface Ctx {
  readonly world: World;
  readonly project: Ids.ProjectId;
  readonly other: Ids.ProjectId;
  readonly human: Ids.HumanId;
}

export const contextFor = (scene: Scene): Ctx => ({
  world: makeWorld(scene.salt),
  project: Schema.decodeSync(Ids.ProjectId)(`p${scene.project}`),
  other: Schema.decodeSync(Ids.ProjectId)(`q${scene.other}`),
  human: Schema.decodeSync(Ids.HumanId)(`h${scene.human}`),
});

// ---- bodies: the exact text of a change, written by this file

export type GrantKind = "human" | "window" | "agent" | "hands" | "command";

export const GRANT_KINDS: ReadonlyArray<GrantKind> = ["human", "window", "agent", "hands", "command"];

const CLIENT_KINDS: ReadonlyArray<Kind> = ["window", "agent", "hands", "command"];

/** The ways a body can be a change and not its one text. */
export const FORMS = [
  "a space added",
  "keys in another order",
  "an extra key",
  "no line feed",
  "two line feeds",
  "a CRLF",
] as const;

type Form = (typeof FORMS)[number];

/** The fields of a change as written, read back from its text, so a body can be bent without a hand-written tag. */
const fieldsFrom = (change: Change.Change): Readonly<Record<string, string>> =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)))(Change.text(change));

/** The same change, written as a body that is not its one text. */
export const formed = (change: Change.Change, form: Form): string => {
  const fields = fieldsFrom(change);
  const compact = JSON.stringify(fields);

  switch (form) {
    case "a space added":
      return `${compact.replace(",", ", ")}\n`;
    case "keys in another order":
      return `${JSON.stringify(Object.fromEntries(Object.entries(fields).toReversed()))}\n`;
    case "an extra key":
      return `${JSON.stringify({ ...fields, extra: "x" })}\n`;
    case "no line feed":
      return compact;
    case "two line feeds":
      return `${compact}\n\n`;
    case "a CRLF":
      return `${compact}\r\n`;
  }
};

/** A granted change's text with another kind written in, so a kind no grant takes has the one text of a change in every other way. */
export const withKind = (change: Change.Change, kind: string): string =>
  `${JSON.stringify({ ...fieldsFrom(change), kind })}\n`;

/** A created change: the device and the sheet are keys of the world. */
export const created = (ctx: Ctx, device: number, sheet: number): Change.Change =>
  Change.Created.make({
    project: ctx.project,
    human: ctx.human,
    device: ctx.world(device).key,
    sheet: ctx.world(sheet).key,
  });

/** A grant of the key of a number, in the project given or the scene's. */
export const granted = (
  ctx: Ctx,
  target: number,
  kind: GrantKind,
  project: Ids.ProjectId = ctx.project,
): Change.Change => Change.Granted.make({ project, key: ctx.world(target).key, kind });

/** A revoke of the key of a number. */
export const revoked = (ctx: Ctx, target: number): Change.Change =>
  Change.Revoked.make({ project: ctx.project, key: ctx.world(target).key });

/** A signed value from its parts, as a caller past the types may make it: the text is signed as it is, and the envelope names the key it names. */
export const signText = (body: string, signer: Pair, envelope: Pair = signer): Signed.Signed =>
  new Signed.Signed({ key: envelope.key, body, signature: ed25519.sign(utf8(body), signer.secret) });

/** The changes one scene can write, one of each tag and each kind, with the first key of the world as the one that signs. */
export const changesFor = (scene: Scene): ReadonlyArray<Change.Change> => {
  const ctx = contextFor(scene);

  return [created(ctx, 0, 1), ...GRANT_KINDS.map((kind, index) => granted(ctx, 10 + index, kind)), revoked(ctx, 20)];
};

// ---- moves: what a history does, and what a project must answer

/** One move of a history. Each is one signed value. */
export type Move =
  | { readonly _: "grant"; readonly signer: number; readonly target: number; readonly kind: GrantKind }
  | { readonly _: "revoke"; readonly signer: number; readonly target: number }
  | { readonly _: "created"; readonly signer: number }
  | { readonly _: "other"; readonly signer: number; readonly target: number }
  | { readonly _: "form"; readonly signer: number; readonly target: number; readonly form: Form }
  | { readonly _: "kind"; readonly signer: number; readonly target: number; readonly kind: "passkey" | "recovery" }
  | { readonly _: "swapped"; readonly signer: number; readonly target: number }
  | { readonly _: "forged"; readonly envelope: number; readonly signedBy: number; readonly target: number };

/** The signed value of a move. */
export const signedMove = (ctx: Ctx, move: Move): Signed.Signed => {
  const pair = (n: number) => ctx.world(n);
  const body = (change: Change.Change) => Change.text(change);

  switch (move._) {
    case "grant":
      return signText(body(granted(ctx, move.target, move.kind)), pair(move.signer));
    case "revoke":
      return signText(body(revoked(ctx, move.target)), pair(move.signer));
    case "created":
      return signText(body(created(ctx, move.signer, move.signer + 1)), pair(move.signer));
    case "other":
      return signText(body(granted(ctx, move.target, "window", ctx.other)), pair(move.signer));
    case "form":
      return signText(formed(granted(ctx, move.target, "window"), move.form), pair(move.signer));
    case "kind":
      return signText(withKind(granted(ctx, move.target, "window"), move.kind), pair(move.signer));
    case "swapped":
      // The signature is the signer's over another change, and the envelope and the body are the grant's.
      return new Signed.Signed({
        key: pair(move.signer).key,
        body: body(granted(ctx, move.target, "window")),
        signature: ed25519.sign(utf8(body(revoked(ctx, move.target))), pair(move.signer).secret),
      });
    case "forged":
      return signText(body(granted(ctx, move.target, "window")), pair(move.signedBy), pair(move.envelope));
  }
};

// ---- the model: a plain list of keys

/** One key of the model: its number in the world, its kind, who let it in (`undefined` for a key that came with the project) and who put it out. */
interface Row {
  readonly n: number;
  readonly kind: Kind;
  readonly grantedBy: number | undefined;
  readonly out: { readonly revokedBy: number; readonly revokedKey: number } | undefined;
}

export interface Model {
  readonly rows: ReadonlyArray<Row>;
}

/** The model of a project that was just created by key 0 and sheet 1. */
export const modelCreated: Model = {
  rows: [
    { n: 0, kind: "human", grantedBy: undefined, out: undefined },
    { n: 1, kind: "recovery", grantedBy: undefined, out: undefined },
  ],
};

type Verdict = { readonly _: "ok"; readonly model: Model } | { readonly _: "refused"; readonly reason: Reason };

const refused = (reason: Reason): Verdict => ({ _: "refused", reason });

/** What a project must answer to a move, and the model it is then. The checks are the plan's, in its order. */
export const judge = (model: Model, move: Move): Verdict => {
  const at = (n: number) => model.rows.find((row) => row.n === n);
  const signer = at(move._ === "forged" ? move.envelope : move.signer);

  if (signer === undefined) {
    return refused("UnknownKey");
  }

  if (signer.out !== undefined) {
    return refused("KeyOut");
  }

  switch (move._) {
    case "swapped":
    case "forged":
      return refused("BadSignature");
    case "form":
    case "kind":
      return refused("NotAChange");
    case "other":
      return refused("OtherProject");
    case "created":
      return refused("AlreadyCreated");
    default:
      break;
  }

  if (signer.kind !== "human") {
    return refused("NotHuman");
  }

  if (move._ === "grant") {
    return at(move.target) === undefined
      ? {
          _: "ok",
          model: { rows: [...model.rows, { n: move.target, kind: move.kind, grantedBy: signer.n, out: undefined }] },
        }
      : refused("KeyKnown");
  }

  const target = at(move.target);

  if (target === undefined || target.out !== undefined) {
    return refused("NotIn");
  }

  if (target.n === signer.n) {
    return refused("SelfRevoke");
  }

  if (target.kind === "recovery") {
    return refused("SheetNotRevoked");
  }

  const out = { revokedBy: signer.n, revokedKey: target.n };

  return {
    _: "ok",
    model: {
      rows: model.rows.map((row) =>
        row.n === target.n || (row.out === undefined && CLIENT_KINDS.includes(row.kind) && row.grantedBy === target.n)
          ? { ...row, out }
          : row,
      ),
    },
  };
};

/** The keys a project must hold for a model, in the order they came. */
export const keysFor = (ctx: Ctx, model: Model): ReadonlyArray<Key> =>
  model.rows.map((row): Key => ({
    id: ctx.world(row.n).key,
    kind: row.kind,
    human: ctx.human,
    origin:
      row.grantedBy === undefined
        ? Origin.cases.created.make({})
        : Origin.cases.granted.make({ grantedBy: ctx.world(row.grantedBy).key }),
    state:
      row.out === undefined
        ? State.cases.in.make({})
        : State.cases.out.make({
            revokedBy: ctx.world(row.out.revokedBy).key,
            revokedKey: ctx.world(row.out.revokedKey).key,
          }),
  }));

/** The keys a project holds, as plain data: what a law compares with `keysFor`. */
export const keysHeld = (project: Project): ReadonlyArray<Key> =>
  project.keys.map((key) => ({
    id: key.id,
    kind: key.kind,
    human: key.human,
    origin: key.origin,
    state: key.state,
  }));

/** The first signed value of a scene: key 0 creates the project, with key 1 as its sheet. */
export const createdSigned = (ctx: Ctx): Signed.Signed => signText(Change.text(created(ctx, 0, 1)), ctx.world(0));

/** The project of a scene's `created`, or a failure the law reports. */
export const startProject = (ctx: Ctx): Project => {
  const started = Project.created(createdSigned(ctx));

  if (Result.isFailure(started)) {
    throw new Error(`the created change was refused: ${started.failure.reason}`);
  }

  return started.success;
};

/** The reason of a refusal, or `ok`. */
export const answer = (result: Result.Result<Project, ChangeRefused>): string =>
  Result.isSuccess(result) ? "ok" : result.failure.reason;

// ---- the walker: it reads the model it folds, and picks the next move from what is possible there

interface Step {
  readonly move: Move;
  readonly signed: Signed.Signed;
  readonly verdict: Verdict;
}

/** A source of numbers: each call gives a whole number below `limit`, from the scene's drawn numbers. */
const numbers = (picks: ReadonlyArray<number>) => {
  let index = 0;

  return (limit: number): number => {
    const picked = picks[index % picks.length] ?? 0;
    index += 1;

    return picked % limit;
  };
};

const nth = <A>(list: ReadonlyArray<A>, next: (limit: number) => number): A | undefined =>
  list.length === 0 ? undefined : list[next(list.length)];

/** The next move at a model: a move that is valid most of the time, and one of each way to be wrong the rest. */
const nextMove = (model: Model, next: (limit: number) => number): Move => {
  const fresh = Math.max(...model.rows.map((row) => row.n)) + 1;
  const live = model.rows.filter((row) => row.out === undefined);
  const humans = live.filter((row) => row.kind === "human");
  const human = nth(humans, next)?.n ?? 0;
  const roll = next(24);
  const kind = GRANT_KINDS[next(GRANT_KINDS.length)] ?? "window";
  const stranger = 5000 + next(50);

  if (roll < 7) {
    return { _: "grant", signer: human, target: fresh, kind };
  }

  if (roll < 12) {
    const targets = live.filter((row) => row.n !== human && row.kind !== "recovery");
    const target = nth(targets, next)?.n ?? human;

    return { _: "revoke", signer: human, target };
  }

  switch (roll) {
    case 12:
      return { _: "grant", signer: human, target: nth(model.rows, next)?.n ?? 0, kind };
    case 13:
      return { _: "revoke", signer: human, target: stranger };
    case 14:
      return {
        _: "revoke",
        signer: human,
        target:
          nth(
            model.rows.filter((row) => row.out !== undefined),
            next,
          )?.n ?? stranger,
      };
    case 15:
      return { _: "revoke", signer: human, target: human };
    case 16:
      return { _: "revoke", signer: human, target: 1 };
    case 17:
      return {
        _: "grant",
        signer:
          nth(
            live.filter((row) => row.kind !== "human"),
            next,
          )?.n ?? stranger,
        target: fresh,
        kind,
      };
    case 18:
      return { _: "grant", signer: stranger, target: fresh, kind };
    case 19:
      return {
        _: "grant",
        signer:
          nth(
            model.rows.filter((row) => row.out !== undefined),
            next,
          )?.n ?? stranger,
        target: fresh,
        kind,
      };
    case 20:
      return { _: "form", signer: human, target: fresh, form: FORMS[next(FORMS.length)] ?? FORMS[0] };
    case 21:
      return { _: "kind", signer: human, target: fresh, kind: next(2) === 0 ? "passkey" : "recovery" };
    case 22: {
      const other = nth(
        live.filter((row) => row.n !== human),
        next,
      )?.n;

      return other === undefined || next(2) === 0
        ? { _: "swapped", signer: human, target: fresh }
        : { _: "forged", envelope: human, signedBy: other, target: fresh };
    }

    default:
      return next(2) === 0 ? { _: "other", signer: human, target: fresh } : { _: "created", signer: human };
  }
};

/** A history: a project that was created, and 1 to 40 moves, each valid or not, with the answer each must get. */
export const historyFor = (scene: Scene): { readonly ctx: Ctx; readonly steps: ReadonlyArray<Step> } => {
  const ctx = contextFor(scene);
  const next = numbers(scene.picks);
  const length = 1 + next(40);
  const steps: Array<Step> = [];
  let model = modelCreated;

  for (let index = 0; index < length; index++) {
    const move = nextMove(model, next);
    const verdict = judge(model, move);
    steps.push({ move, signed: signedMove(ctx, move), verdict });
    model = verdict._ === "ok" ? verdict.model : model;
  }

  return { ctx, steps };
};

/** The model after a history. */
export const modelAfter = (steps: ReadonlyArray<Step>): Model =>
  steps.reduce((model, step) => (step.verdict._ === "ok" ? step.verdict.model : model), modelCreated);

// ---- the fixture: a project with a key of each kind, in and out, for the laws that name a class

/** The numbers of the fixture's keys. Each human key is granted by D or L, and each client key by a human key. */
export const N = {
  /** The device that created the project, of kind human. */
  D: 0,
  /** The sheet, of kind recovery. */
  S: 1,
  /** A second human key, granted by D. */
  L: 2,
  W: 3,
  A: 4,
  H: 5,
  C: 6,
  X: 7,
  /** A human key granted by D, who lets in a window key and a human key. */
  P: 8,
  PW: 9,
  Y: 10,
  /** A human key granted by D, who lets in one key of each client kind. */
  R: 11,
  R1: 12,
  R2: 13,
  R3: 14,
  R4: 15,
  /** A window key granted by D, who lets in nothing. */
  Q: 16,
  /** A key the project never had. */
  Z: 100,
} as const;

const grant = (signer: number, target: number, kind: GrantKind): Move => ({ _: "grant", signer, target, kind });

/** The moves that build the fixture: every key in. */
const GRANTS: ReadonlyArray<Move> = [
  grant(N.D, N.L, "human"),
  grant(N.D, N.W, "window"),
  grant(N.L, N.A, "agent"),
  grant(N.D, N.H, "hands"),
  grant(N.L, N.C, "command"),
  grant(N.D, N.X, "window"),
  grant(N.D, N.P, "human"),
  grant(N.P, N.PW, "window"),
  grant(N.P, N.Y, "human"),
  grant(N.D, N.R, "human"),
  grant(N.R, N.R1, "window"),
  grant(N.R, N.R2, "agent"),
  grant(N.R, N.R3, "hands"),
  grant(N.R, N.R4, "command"),
  grant(N.D, N.Q, "window"),
];

const revoke = (signer: number, target: number): Move => ({ _: "revoke", signer, target });

/** The moves that follow: P goes out with the window key it let in, R with each client key it let in, and Q alone. */
const REVOKES: ReadonlyArray<Move> = [revoke(N.L, N.P), revoke(N.L, N.R), revoke(N.D, N.Q)];

/** A project a law probes: the project, the model it must match, and every value signed on the way. */
interface Fixture {
  readonly ctx: Ctx;
  readonly project: Project;
  readonly model: Model;
  readonly signed: ReadonlyArray<Signed.Signed>;
}

/** Folds moves into a project and its model, and fails the law at once if either does not take a move that the model takes. */
export const fold = (ctx: Ctx, from: Fixture | undefined, moves: ReadonlyArray<Move>): Fixture => {
  const start = from ?? {
    ctx,
    project: startProject(ctx),
    model: modelCreated,
    signed: [createdSigned(ctx)],
  };

  return moves.reduce((fixture, move): Fixture => {
    const verdict = judge(fixture.model, move);
    const signed = signedMove(ctx, move);
    const applied = fixture.project.apply(signed);

    if (verdict._ !== "ok" || Result.isFailure(applied)) {
      throw new Error(
        `a fixture move was not taken: ${JSON.stringify(move)} gave ${answer(applied)} and the model ${verdict._ === "ok" ? "ok" : verdict.reason}`,
      );
    }

    return { ctx, project: applied.success, model: verdict.model, signed: [...fixture.signed, signed] };
  }, start);
};

/** The fixture with every key in. */
export const liveFixture = (scene: Scene): Fixture => fold(contextFor(scene), undefined, GRANTS);

/** The fixture after its three revokes. */
export const finalFixture = (scene: Scene): Fixture => fold(contextFor(scene), liveFixture(scene), REVOKES);

/** The key numbers that are in, and out, for a model. */
export const livesIn = (model: Model): ReadonlyArray<number> =>
  model.rows.filter((row) => row.out === undefined).map((row) => row.n);

// ---- watching: every span and log line a program makes

/** What one run of a program did: how it ended, every span it made, and every log line, as structured JSON text. */
interface Watched<A, E> {
  readonly exit: Exit.Exit<A, E>;
  readonly spans: ReadonlyArray<Tracer.Span>;
  readonly logs: ReadonlyArray<string>;
}

/** Runs `program` under a tracer that keeps every span and a logger that keeps every line, at every log level. */
export const watched = <A, E, R>(program: Effect.Effect<A, E, R>): Effect.Effect<Watched<A, E>, never, R> =>
  Effect.gen(function* () {
    const delegate = yield* Tracer.Tracer;
    const spans: Array<Tracer.Span> = [];
    const logs: Array<string> = [];

    const tracer = Tracer.make({
      span(options) {
        const span = delegate.span(options);
        spans.push(span);

        return span;
      },
    });

    const logger = Logger.map(Logger.formatStructured, (entry) => {
      logs.push(JSON.stringify(entry));
    });

    const exit = yield* program.pipe(
      Effect.withTracer(tracer),
      Effect.provide(Logger.layer([logger])),
      Effect.provideService(References.MinimumLogLevel, "All"),
      Effect.exit,
    );

    return { exit, spans, logs };
  });

/** Everything `inspect` can show, on one line, so a byte string prints its numbers with `, ` between. */
const WHOLE = { depth: null, showHidden: true, breakLength: Infinity, maxArrayLength: null } as const;

/**
 * How a span ended, as an exporter would say it: the failure's cause when it failed, and nothing of a value it succeeded with, since the native span keeps the exit
 * in memory and no exporter sends a success value.
 */
const ending = (span: Tracer.Span): string => {
  const status = span.status;

  if (!Predicate.hasProperty(status, "exit")) {
    return "started";
  }

  const exit = status.exit;

  return Exit.isFailure(exit) ? `${Cause.pretty(exit.cause)}\n${inspect(exit.cause, WHOLE)}` : "ended";
};

/** The text a span holds: its name, its attributes, its events and how it ended. */
export const spanText = (span: Tracer.Span): string =>
  [
    span.name,
    ...[...span.attributes].map(
      ([key, value]) => `${key}=${Predicate.isString(value) ? value : inspect(value, WHOLE)}`,
    ),
    inspect(Predicate.hasProperty(span, "events") ? span.events : [], WHOLE),
    ending(span),
  ].join("\n");

// ---- looking for a value in every form another system writes it in

/** The forms of a byte string: JSON's object of its numbers, base64, base64url, hex, and its numbers as an array prints them. */
export const byteForms = (found: Uint8Array): ReadonlyArray<string> => [
  JSON.stringify(found),
  Base64.encode(found),
  Base64Url.encode(found),
  Array.from(found, (each) => each.toString(16).padStart(2, "0")).join(""),
  Array.from(found).join(","),
  Array.from(found).join(", "),
];

/** The forms of a text: as it is, as JSON writes it, and its UTF-8 bytes' forms. */
export const textForms = (found: string): ReadonlyArray<string> => [
  found,
  JSON.stringify(found).slice(1, -1),
  ...byteForms(utf8(found)),
];

/** Every way a program shows a thing as text. */
export const displays = (thing: object): ReadonlyArray<string> => [
  String(thing),
  JSON.stringify(thing) ?? "",
  inspect(thing, WHOLE),
  inspect(thing, { ...WHOLE, customInspect: false }),
];

/** The needles that some text holds, cut short so a report never prints a secret in full. */
export const showsAny = (texts: ReadonlyArray<string>, needles: ReadonlyArray<string>): ReadonlyArray<string> => {
  // One text, joined by a NUL no needle holds, so each needle is looked for once. White space is left out of both sides: `inspect` pads the numbers of a byte string into columns.
  const squeeze = (text: string): string => text.replaceAll(/\s+/gu, "");
  const all = squeeze(texts.join("\u0000"));

  return needles
    .filter((needle) => needle !== "" && all.includes(squeeze(needle)))
    .map((needle) => needle.slice(0, 12));
};

/** What a Signer's own error is in a law: it says nothing a key or a body could be hidden in. */
export class Refused extends Schema.TaggedError<Refused, { readonly brand: unique symbol }>()("Refused", {
  reason: Schema.Literals(["locked", "offline"]),
}) {}

/** The one value of a Result's success, or a failure of the law. */
export const succeeded = <A, E>(result: Result.Result<A, E>): A => {
  if (Result.isFailure(result)) {
    throw new Error(`a Result was to succeed: ${String(result.failure)}`);
  }

  return result.success;
};
