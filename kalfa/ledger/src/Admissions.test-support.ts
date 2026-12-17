// What the admission laws share (ticket 2085): the test admissions and the recorder each one writes to, a model of the log that runs the same rules, and the
// generators of the plan's classes (a) to (l) and (y). Each law applies, to each drawn value, one value made for every class it names, so every class is
// reached in every run. The rules are the test's own code: the model runs them on a list of entries, the ledger runs them inside its append, and the laws
// compare the two.
import {
  Arbitrary,
  Array as Arr,
  Context,
  Effect,
  Exit,
  Layer,
  Option,
  Result,
  Schema,
} from "effect";

import * as Entry from "./Entry.ts";
import * as Errors from "./Errors.ts";
import {
  answered,
  attempt,
  asId,
  asRevision,
  between,
  type Json,
  type Log,
  modelAppend,
  NAME_CHARS,
  type Outcome,
  scribble,
  secretTexture,
  type Service,
  STREAMS,
  stampSecret,
  textBetween,
  TYPES,
  viaRecord,
  viaText,
} from "./Ledger.test-support.ts";
import type { Transaction } from "./Ledger.ts";
import type { Incoming, LedgerAdmission } from "./LedgerAdmission.ts";
import { walked } from "./Walk.test-support.ts";

/** What an arbitrary draws. */
type Drawn<A> = A extends Arbitrary.Arbitrary<infer B> ? B : never;

// ---- the streams and the tags

/** The stream a `reader` rule watches: it holds only `Block` entries. */
const BLOCK = "block/0";

/** The type of the one entry a run appends to the watched stream. */
const BLOCK_TYPE = "Block";

/** The id of that entry, which a `reader` that reads by `get` looks up. */
const BLOCK_ID = "blocker";

/** The streams the `charge` rules write to, one per rule of a list. */
export const QUOTAS: ReadonlyArray<string> = [
  "quota/0",
  "quota/1",
  "quota/2",
  "quota/3",
  "quota/4",
];

/** The type of a charge. */
export const CHARGE_TYPE = "Charged";

/** Every stream an admission law writes to: the package's names, the watched stream and the quotas. */
export const ADMIT_STREAMS: ReadonlyArray<string> = [...STREAMS, BLOCK, ...QUOTAS];

/** The types a `refuse` rule may refuse: the moves' types, a charge's and a blocker's, so a rule that ran on a charge would refuse it. */
const REFUSABLE: ReadonlyArray<string> = [...TYPES, CHARGE_TYPE, BLOCK_TYPE];

/** The five tags a list of test admissions is made of: the rule at place `k` of a list is the tag at place `k`. */
export class RuleOne extends Context.Service<RuleOne, LedgerAdmission>()(
  "@kalfa/ledger/test/RuleOne",
) {}

export class RuleTwo extends Context.Service<RuleTwo, LedgerAdmission>()(
  "@kalfa/ledger/test/RuleTwo",
) {}

export class RuleThree extends Context.Service<RuleThree, LedgerAdmission>()(
  "@kalfa/ledger/test/RuleThree",
) {}

class RuleFour extends Context.Service<RuleFour, LedgerAdmission>()(
  "@kalfa/ledger/test/RuleFour",
) {}

class RuleFive extends Context.Service<RuleFive, LedgerAdmission>()(
  "@kalfa/ledger/test/RuleFive",
) {}

export const RULE_TAGS = [RuleOne, RuleTwo, RuleThree, RuleFour, RuleFive] as const;

/** Any of the five tags. */
type RuleTag = (typeof RULE_TAGS)[number];

/** An admission that lets every entry in, for the suites that run whole on a ledger with one admission (M3). */
export class LetsAll extends Context.Service<LetsAll, LedgerAdmission>()(
  "@kalfa/ledger/test/LetsAll",
) {}

/** Its layer. */
export const letsAllLayer: Layer.Layer<LetsAll> = Layer.succeed(
  LetsAll,
  LetsAll.of({ admit: () => Result.void }),
);

// ---- the rules

/** How a `reader` looks at the stream it watches: a read of it, a get of the blocker's id, or its head. */
export const LOOKS = ["read", "get", "head"] as const;

type Look = (typeof LOOKS)[number];

/**
 * What a test admission does: let everything in; refuse entries of some types; append a charge to its quota stream, then refuse once the quota holds more
 * than `limit` charges; or refuse while the watched stream shows a blocker, by a read, a get or its head.
 */
export type Rule =
  | { readonly kind: "pass" }
  | { readonly kind: "refuse"; readonly types: ReadonlyArray<string>; readonly reason: string }
  | {
      readonly kind: "charge";
      readonly quota: string;
      readonly limit: number;
      readonly reason: string;
    }
  | { readonly kind: "reader"; readonly look: Look; readonly reason: string };

/** Whether the watched stream shows the blocker, by the look the rule takes. */
const blocked = (look: Look, tx: Transaction): boolean => {
  if (look === "read") {
    return walked(tx, BLOCK, asRevision(0)).some((each) => each.type === BLOCK_TYPE);
  }

  if (look === "get") {
    return Option.isSome(tx.get(BLOCK, asId(BLOCK_ID)));
  }

  return tx.head(BLOCK).revision > 0;
};

/** A rule's answer for an entry, on a handle: the ledger's inside its append, or the model's. */
const decide = (rule: Rule, entry: Incoming, tx: Transaction): Result.Result<void, string> => {
  if (rule.kind === "refuse") {
    return rule.types.includes(entry.type) ? Result.fail(rule.reason) : Result.void;
  }

  if (rule.kind === "charge") {
    const next = tx.head(rule.quota).revision + 1;
    const charged = tx.append(rule.quota, asId(`charge-${next}`), {
      type: CHARGE_TYPE,
      body: { stream: entry.stream, id: entry.id },
    });

    if (Result.isFailure(charged)) {
      return Result.fail(`the charge was refused: ${charged.failure._tag}`);
    }

    return tx.head(rule.quota).revision > rule.limit ? Result.fail(rule.reason) : Result.void;
  }

  if (rule.kind === "reader") {
    return blocked(rule.look, tx) ? Result.fail(rule.reason) : Result.void;
  }

  return Result.void;
};

/** What an admission saw when it was called: the head of the stream it admits, whether that stream holds the entry's id, and the head of each quota. */
interface View {
  readonly own: { readonly revision: number; readonly position: number };
  readonly held: boolean;
  readonly quotas: ReadonlyArray<number>;
}

/** What the handle shows an admission before it acts. */
const look = (entry: Incoming, tx: Transaction): View => {
  const own = tx.head(entry.stream);

  return {
    own: { revision: own.revision, position: own.position },
    held: Option.isSome(tx.get(entry.stream, entry.id)),
    quotas: QUOTAS.map((quota) => tx.head(quota).revision),
  };
};

/** An incoming entry as a law reads it back from a copy: its five parts, plain. */
const Handed = Schema.Struct({
  stream: Schema.String,
  id: Schema.String,
  type: Schema.String,
  body: Schema.Json,
  metadata: Entry.Metadata,
});

type Handed = typeof Handed.Type;

const asHanded = Schema.decodeUnknownSync(Handed);

/** One call of a test admission: its tag's key, the entry it was asked about as it was handed (a copy made then), and what it saw. */
export interface Call {
  readonly admission: string;
  readonly incoming: Handed;
  readonly view: View;
}

/** What the test admissions of one run did: every call in the order made, and every handle each was given. */
export interface Recorder {
  readonly calls: Array<Call>;
  readonly handles: Array<{ readonly admission: string; readonly tx: Transaction }>;
}

export const recorder = (): Recorder => ({ calls: [], handles: [] });

/** A copy of what an admission was handed, made when it was called, so a later change to the value shows. */
const snapshot = (entry: Incoming): Handed =>
  asHanded(
    viaText({
      stream: entry.stream,
      id: entry.id,
      type: entry.type,
      body: entry.body,
      metadata: entry.metadata,
    }),
  );

/** An admission a law made itself, which no model runs: a broken one, or one that scribbles on what it is handed. It records nothing. */
export interface Given {
  readonly kind: "given";
  readonly admission: LedgerAdmission;
}

/**
 * A test admission of a rule, written as a class whose `admit` is a method that reads its own fields through `this`, as a package may write one: it records its
 * call, then answers as the rule says. A ledger that calls `admit` detached from its service finds no fields, and the admission breaks.
 */
class Ruled implements LedgerAdmission {
  readonly key: string;
  readonly rule: Rule;
  readonly seen: Recorder;

  constructor(key: string, rule: Rule, seen: Recorder) {
    this.key = key;
    this.rule = rule;
    this.seen = seen;
  }

  admit(entry: Incoming, tx: Transaction): Result.Result<void, string> {
    this.seen.calls.push({ admission: this.key, incoming: snapshot(entry), view: look(entry, tx) });
    this.seen.handles.push({ admission: this.key, tx });

    return decide(this.rule, entry, tx);
  }
}

/** A test admission of a rule; a given admission is itself. */
const ruled = (key: string, rule: Rule | Given, seen: Recorder): LedgerAdmission =>
  rule.kind === "given" ? rule.admission : new Ruled(key, rule, seen);

/** The five tags' layers, together. */
type RuleLayer = Layer.Layer<RuleOne | RuleTwo | RuleThree | RuleFour | RuleFive>;

/** A list of rules as admissions: the tags in order, and one layer that gives all five tags (a tag past the list lets everything in, and is never asked). */
export const admitting = (
  rules: ReadonlyArray<Rule | Given>,
  seen: Recorder,
): { readonly tags: ReadonlyArray<RuleTag>; readonly layer: RuleLayer } => {
  const at = (tag: RuleTag, place: number): LedgerAdmission =>
    ruled(
      tag.key,
      Arr.get(rules, place).pipe(Option.getOrElse((): Rule | Given => ({ kind: "pass" }))),
      seen,
    );

  return {
    tags: RULE_TAGS.slice(0, rules.length),
    layer: Layer.mergeAll(
      Layer.succeed(RuleOne, at(RuleOne, 0)),
      Layer.succeed(RuleTwo, at(RuleTwo, 1)),
      Layer.succeed(RuleThree, at(RuleThree, 2)),
      Layer.succeed(RuleFour, at(RuleFour, 3)),
      Layer.succeed(RuleFive, at(RuleFive, 4)),
    ),
  };
};

// ---- the model: the plan's step 11 on a list of entries, with the same rules

/** The model's handle over a draft of the log: what a step's handle answers, as the plan says it must. Its read answers the whole rest as one page. */
const modelTx = (draft: Log, now: number): Transaction => ({
  read: (stream, after) => ({
    entries: draft.filter((each) => each.stream === stream && each.revision > after),
    next: Option.none(),
  }),
  get: (stream, id) =>
    Option.fromUndefinedOr(draft.find((each) => each.stream === stream && each.id === id)),
  head: (stream) => {
    const newest = draft.findLast((each) => each.stream === stream);

    return {
      revision: newest?.revision ?? asRevision(0),
      position: newest?.position ?? Schema.decodeUnknownSync(Entry.Position)(0),
    };
  },
  append: (stream, id, entry) => {
    const modeled = modelAppend(draft, now, stream, id, entry);

    return modeled.entry === undefined
      ? Result.fail(new Errors.IdReused({}))
      : Result.succeed(
          Entry.Placed.make({ revision: modeled.entry.revision, position: modeled.entry.position }),
        );
  },
});

/** An append a law makes: a stream, an id and an entry that pass every check. */
export interface Good {
  readonly stream: string;
  readonly id: string;
  readonly type: string;
  readonly body: Json;
}

/** The entry as an admission must be handed it: as JSON text gives it back, metadata `{}`. */
const incomingOf = (sent: Good): Incoming => ({
  stream: sent.stream,
  id: asId(sent.id),
  type: sent.type,
  body: viaText(sent.body),
  metadata: viaRecord({}),
});

/** A charge's body read back: the stream and id of the entry it was made for. */
export const chargeOf = Schema.decodeUnknownSync(
  Schema.Struct({ stream: Schema.String, id: Schema.String }),
);

/** The text `answered` gives an append that the admission `admission` refused. */
const refusedBy = (admission: string, reason: string): string =>
  answered(Exit.fail(new Errors.AdmissionRefused({ admission, reason })));

/**
 * The model's plain append under a list of admissions: a resend or a reused id answers before any admission (steps 9 and 10), and a new entry is asked of each
 * admission in order, on a draft that holds the earlier ones' charges; the first refusal keeps nothing, and else the charges and then the entry are kept.
 */
export const modelAdmit = (
  log: Log,
  rules: ReadonlyArray<Rule>,
  sent: Good,
  calls: Array<Call>,
  now: number = 0,
): string => {
  if (log.some((each) => each.stream === sent.stream && each.id === sent.id)) {
    return modelAppend(log, now, sent.stream, sent.id, sent).said;
  }

  const draft = [...log];
  const entry = incomingOf(sent);

  for (const [at, rule] of rules.entries()) {
    const admission = Arr.getUnsafe(RULE_TAGS, at).key;
    const tx = modelTx(draft, now);

    calls.push({ admission, incoming: snapshot(entry), view: look(entry, tx) });

    const verdict = decide(rule, entry, tx);

    if (Result.isFailure(verdict)) {
      return refusedBy(admission, verdict.failure);
    }
  }

  log.splice(0, log.length, ...draft);

  return modelAppend(log, now, sent.stream, sent.id, sent).said;
};

// ---- (a) and (b): good appends under drawn lists of admissions

/** One drawn rule: its kind and every number a kind may read. */
const ruleTexture = Arbitrary.all({
  kind: between(0, 3),
  types: between(1, 2 ** REFUSABLE.length - 1),
  limit: between(0, 8),
  look: between(0, 2),
  reason: textBetween(NAME_CHARS, 1, 20),
});

/** What the admitted laws draw once: a list of 0 to 4 rules, the streams in play, the appends, and a reason and a look for the fixed lists. */
export const admittedTexture = Arbitrary.all({
  rules: Arbitrary.array(ruleTexture, { minLength: 0, maxLength: 4 }),
  streams: between(1, 4),
  moves: Arbitrary.array(
    Arbitrary.all({ stream: between(0, 4), type: between(0, 3), leaf: between(0, 1000) }),
    {
      minLength: 1,
      maxLength: 20,
    },
  ),
  blockAt: between(0, 20),
  reason: textBetween(NAME_CHARS, 1, 20),
  look: between(0, 2),
});

type AdmittedTexture = Drawn<typeof admittedTexture>;

/** A drawn rule as the rule at place `at` of its list. */
const asRule = (drawn: Drawn<typeof ruleTexture>, at: number): Rule => {
  if (drawn.kind === 1) {
    return {
      kind: "refuse",
      types: REFUSABLE.filter((_, bit) => (drawn.types & (1 << bit)) !== 0),
      reason: drawn.reason,
    };
  }

  if (drawn.kind === 2) {
    return {
      kind: "charge",
      quota: Arr.getUnsafe(QUOTAS, at),
      limit: drawn.limit,
      reason: drawn.reason,
    };
  }

  if (drawn.kind === 3) {
    return { kind: "reader", look: Arr.getUnsafe(LOOKS, drawn.look), reason: drawn.reason };
  }

  return { kind: "pass" };
};

/** A named list of rules. */
interface Listed {
  readonly id: string;
  readonly rules: ReadonlyArray<Rule>;
}

/**
 * The lists of (a): the drawn one; the four kinds, with a quota of 3 that the opening appends pass, in both orders; a reader of each look behind a pass; and
 * (b), the empty list. Each run reaches every kind's refusal, and an entry kept with its charge.
 */
export const admissionLists = (texture: AdmittedTexture): ReadonlyArray<Listed> => {
  const charge: Rule = {
    kind: "charge",
    quota: Arr.getUnsafe(QUOTAS, 0),
    limit: 3,
    reason: `quota ${texture.reason}`,
  };
  const refuse: Rule = { kind: "refuse", types: ["Failed"], reason: `no ${texture.reason}` };
  const reader = (look: Look): Rule => ({
    kind: "reader",
    look,
    reason: `blocked ${texture.reason}`,
  });
  const four: ReadonlyArray<Rule> = [
    charge,
    refuse,
    reader(Arr.getUnsafe(LOOKS, texture.look)),
    { kind: "pass" },
  ];

  return [
    { id: "the drawn list", rules: texture.rules.map(asRule) },
    { id: "charge, refuse, reader, pass", rules: four },
    // Reversed, each charge rule keeps its own quota stream: the rule at place 3 charges quota/0 as before.
    { id: "pass, reader, refuse, charge", rules: four.toReversed() },
    ...LOOKS.map((each): Listed => ({
      id: `pass, a reader by ${each}`,
      rules: [{ kind: "pass" }, reader(each)],
    })),
    { id: "(b) the empty list", rules: [] },
  ];
};

/** The appends every run starts with: two streams, every type, the one refused by the fixed `refuse` rule third, and more than the fixed quota. */
const OPENING: ReadonlyArray<Good> = [
  { stream: "ci/requests", id: "o0", type: "Requested", body: { n: 0 } },
  { stream: "ci/results", id: "o1", type: "Done", body: [1] },
  { stream: "ci/requests", id: "o2", type: "Failed", body: "two" },
  { stream: "ci/results", id: "o3", type: "Other", body: null },
  { stream: "ci/requests", id: "o4", type: "Done", body: { n: 4 } },
];

/** The blocker: the one entry of the watched stream. A `reader` refuses every entry after it is kept. */
const BLOCKER: Good = { stream: BLOCK, id: BLOCK_ID, type: BLOCK_TYPE, body: { block: true } };

/** The appends of (a): the opening, the blocker, then the drawn appends, each under its own new id, with the blocker again at a drawn place among them. */
export const admittedMoves = (texture: AdmittedTexture): ReadonlyArray<Good> => {
  const pool = STREAMS.slice(0, texture.streams);

  const drawn = texture.moves.map((move, at): Good => ({
    stream: Arr.getUnsafe(pool, move.stream % pool.length),
    id: `m${at}`,
    type: Arr.getUnsafe(TYPES, move.type),
    body: { leaf: move.leaf, at },
  }));

  const place = texture.blockAt % (drawn.length + 1);

  // The second blocker is a resend of the first when the first was kept, and a new entry when an admission refused it.
  return [...OPENING, BLOCKER, ...drawn.slice(0, place), BLOCKER, ...drawn.slice(place)];
};

// ---- (c): two charges in both orders

/** What the order law draws once: two quotas and the appends. */
export const ordersTexture = Arbitrary.all({
  first: between(0, 6),
  second: between(0, 6),
  appends: between(1, 12),
  reasons: Arbitrary.array(textBetween(NAME_CHARS, 1, 20), { minLength: 2, maxLength: 2 }),
});

/** The two charge rules of (c), each on its own quota stream whatever its place, and the appends they see. */
export const orders = (
  texture: Drawn<typeof ordersTexture>,
): { readonly first: Rule; readonly second: Rule; readonly moves: ReadonlyArray<Good> } => ({
  first: {
    kind: "charge",
    quota: Arr.getUnsafe(QUOTAS, 0),
    limit: texture.first,
    reason: `first ${Arr.getUnsafe(texture.reasons, 0)}`,
  },
  second: {
    kind: "charge",
    quota: Arr.getUnsafe(QUOTAS, 1),
    limit: texture.second,
    reason: `second ${Arr.getUnsafe(texture.reasons, 1)}`,
  },
  // One more append than the larger quota, so both orders meet a refusal.
  moves: Arr.range(0, Math.max(texture.appends, texture.first, texture.second)).map((at): Good => ({
    stream: Arr.getUnsafe(STREAMS, at % 2),
    id: `c${at}`,
    type: "T",
    body: { at },
  })),
});

// ---- (g): metadata of every kind

/** What the metadata law draws once: random slots, a word, and the JSON a stamp answers and a writer forges. */
export const metadataTexture = Arbitrary.all({
  slots: Arbitrary.schema(Entry.Metadata),
  word: textBetween(NAME_CHARS, 1, 20),
  stamp: Arbitrary.schema(Schema.Json),
  forged: Arbitrary.schema(Schema.Json),
});

/** The writer's metadata of (g): left out, `{}`, random slots, an identity slot shaped as a direct call's, and one shaped as a stamped call's. */
export const admittedMetadata = (
  texture: Drawn<typeof metadataTexture>,
): ReadonlyArray<{ readonly id: string; readonly value: Entry.Metadata | undefined }> => [
  { id: "left out", value: undefined },
  { id: "the empty record", value: {} },
  { id: "random slots", value: texture.slots },
  {
    id: "a direct-shaped identity slot",
    value: { identity: { _tag: "direct", key: texture.word } },
  },
  {
    id: "a stamped-shaped identity slot",
    value: { identity: { _tag: "stamped", by: texture.word }, other: 1 },
  },
];

// ---- (h): steps that append under admissions

/** What the step law draws once: how many appends a step makes, which one is refused (0 for none), a leaf, a word, and a look for the reader. */
export const admittedStepTexture = Arbitrary.all({
  appends: between(1, 5),
  stopAt: between(0, 5),
  held: between(0, 3),
  leaf: between(0, 1000),
  word: textBetween(NAME_CHARS, 1, 20),
  look: between(0, 2),
});

/** The type a step's refused append has: the one type the step law's `refuse` rule refuses. */
export const STOP_TYPE = "Stop";

/** The stream a step law's step appends to. */
export const STEP_STREAM = "ci/requests";

/** How a step of (h) goes on once an admission refused one of its appends. */
export const STEP_WAYS = [
  "lets the refusal through",
  "catches it and returns",
  "catches it and calls the handle again",
  "throws after its appends",
] as const;

type StepWay = (typeof STEP_WAYS)[number];

/** What a step of (h) saw: each of its appends, as it answered or what it threw, and each call it made once one had thrown. */
export interface StepSeen {
  readonly appends: Array<Outcome>;
  readonly after: Array<Outcome>;
}

/** The entry of a step's `at`-th append, from 1: of type `Stop` at `stopAt`, plain else. */
const stepEntry = (texture: Drawn<typeof admittedStepTexture>, at: number) => ({
  type: at === texture.stopAt ? STOP_TYPE : "T",
  body: { leaf: texture.leaf, at },
});

/** The step of (h): it makes its appends, then goes on the way `way` says. It answers how many appends it made. */
export const admittedStep =
  (way: StepWay, texture: Drawn<typeof admittedStepTexture>, seen: StepSeen) =>
  (tx: Transaction): number => {
    for (const at of Arr.range(1, texture.appends)) {
      const append = () => tx.append(STEP_STREAM, asId(`s${at}`), stepEntry(texture, at));

      if (way === "lets the refusal through" || way === "throws after its appends") {
        seen.appends.push({ threw: false, value: append() });
      } else {
        seen.appends.push(attempt(append));
      }
    }

    if (
      way === "catches it and calls the handle again" &&
      seen.appends.some((each) => each.threw)
    ) {
      seen.after.push(
        attempt(() => tx.read(STEP_STREAM, asRevision(0))),
        attempt(() => tx.get(STEP_STREAM, asId("s1"))),
        attempt(() => tx.head(STEP_STREAM)),
        attempt(() => tx.append(STEP_STREAM, asId("again"), { type: "T", body: {} })),
      );
    }

    if (way === "throws after its appends") {
      throw new Error(texture.word);
    }

    return texture.appends;
  };

/** The step of (h) a reader must refuse: it appends the blocker, then an entry the blocker now stops, letting the refusal through or catching it. */
export const blockedStep =
  (caught: boolean, seen: StepSeen) =>
  (tx: Transaction): number => {
    seen.appends.push({
      threw: false,
      value: tx.append(BLOCK, asId(BLOCK_ID), { type: BLOCK_TYPE, body: { block: true } }),
    });

    const after = () => tx.append(STEP_STREAM, asId("after"), { type: "T", body: {} });

    seen.appends.push(caught ? attempt(after) : { threw: false, value: after() });

    return 2;
  };

/** A step of (j): an append of type `Stop`, whose refusal it catches, then a plain one, and it answers that it is done. */
export const blockedByStop =
  () =>
  (tx: Transaction): string => {
    attempt(() => tx.append(STEP_STREAM, asId("b"), { type: STOP_TYPE, body: {} }));
    tx.append(STEP_STREAM, asId("good"), { type: "T", body: {} });

    return "done";
  };

/** A step of (i): an append that is let in, then one of type `Break`, letting what that throws through or catching it. */
export const breakingStep =
  (caught: boolean, leaf: number) =>
  (tx: Transaction): number => {
    tx.append(STEP_STREAM, asId("g1"), { type: "T", body: { leaf } });

    const breaking = () => tx.append(STEP_STREAM, asId("b1"), { type: BREAK_TYPE, body: { leaf } });

    if (caught) {
      attempt(breaking);
    } else {
      breaking();
    }

    return 2;
  };

// ---- (i) and (j): admissions that break

/** The ways an admission breaks, each on the entry of type `Break`: before it, each lets the entry in. The last is no break when the reason is read once, as it must be. */
export const BROKEN_WAYS = [
  "throws an Error",
  "throws a refusal",
  "answers a Promise",
  "answers an Effect",
  "answers undefined",
  "answers a plain object shaped as a Result",
  "answers a failure that is no text",
  "calls the handle it kept from an earlier call",
  "appends to the stream it admits and catches the throw",
  "calls the ledger it runs in through Effect.runSync",
  "calls the ledger it runs in through Effect.runSync and catches the throw",
  "answers a failure whose reason is text when read once and a number after",
] as const;

type BrokenWay = (typeof BROKEN_WAYS)[number];

/** The type of the entry a broken admission breaks on. */
export const BREAK_TYPE = "Break";

/** What the broken law draws once: a word and a leaf. */
export const brokenTexture = Arbitrary.all({
  word: textBetween(NAME_CHARS, 1, 20),
  leaf: between(0, 1000),
});

/** The ledger a re-entrant admission calls, set once the ledger is built. */
export interface Holder {
  ledger: Service | undefined;
}

/** What an admission answers in each way, as a caller from JavaScript can write it: any value, whatever the types say. */
const brokenAnswer = (
  way: BrokenWay,
  entry: Incoming,
  tx: Transaction,
  kept: Array<Transaction>,
  holder: Holder,
  word: string,
): unknown => {
  if (way === "throws an Error") {
    throw new Error(word);
  }

  if (way === "throws a refusal") {
    throw new Errors.AdmissionRefused({ admission: "a refusal thrown", reason: word });
  }

  if (way === "answers a Promise") {
    return Promise.resolve(Result.void);
  }

  if (way === "answers an Effect") {
    return Effect.succeed(Result.void);
  }

  if (way === "answers undefined") {
    return undefined;
  }

  if (way === "answers a plain object shaped as a Result") {
    return { _tag: "Success", success: undefined };
  }

  if (way === "answers a failure that is no text") {
    return Result.fail({ reason: word });
  }

  if (way === "calls the handle it kept from an earlier call") {
    return Arr.getUnsafe(kept, 0).head(entry.stream);
  }

  if (way === "answers a failure whose reason is text when read once and a number after") {
    const reads = { count: 0 };

    return Object.defineProperty(Result.fail(word), "failure", {
      enumerable: true,
      get: () => {
        reads.count += 1;

        return reads.count === 1 ? word : 42;
      },
    });
  }

  if (way === "appends to the stream it admits and catches the throw") {
    Result.try(() => tx.append(entry.stream, asId(`own-${word}`), { type: "T", body: {} }));

    return Result.void;
  }

  const ledger = holder.ledger;

  if (ledger !== undefined) {
    const inner = () =>
      Effect.runSync(ledger.append("elsewhere", asId(`inner-${word}`), { type: "T", body: {} }));

    if (way === "calls the ledger it runs in through Effect.runSync and catches the throw") {
      Result.try(inner);
    } else {
      inner();
    }
  }

  return Result.void;
};

/** A broken admission, made past the types: it lets every entry in and keeps each handle, and on an entry of type `Break` it breaks the way `way` says. */
export const broken = (way: BrokenWay, holder: Holder, word: string): LedgerAdmission => {
  const kept: Array<Transaction> = [];

  const admit = (entry: Incoming, tx: Transaction): unknown => {
    if (entry.type !== BREAK_TYPE) {
      kept.push(tx);

      return Result.void;
    }

    return brokenAnswer(way, entry, tx, kept, holder, word);
  };

  // The shape of an admission, with its admit replaced past the types by one that answers anything.
  return Object.assign({ admit: (): Result.Result<void, string> => Result.void }, { admit });
};

// ---- (k): an admission that scribbles on what it is handed

/** What the scribble law draws once: random JSON for the body and slots for the metadata. */
export const scribbleTexture = Arbitrary.all({
  body: Arbitrary.schema(Schema.Json),
  metadata: Arbitrary.schema(Entry.Metadata),
  leaf: between(0, 1000),
});

// ---- (l) and (y): spans and secrets

/** What the span law draws once: a word, a leaf, and how many appends a kept transaction makes. */
export const admittedSpanTexture = Arbitrary.all({
  word: textBetween(NAME_CHARS, 1, 20),
  leaf: between(0, 1000),
  appends: between(1, 4),
});

/** What the secret law draws once: a secret, and a reason a refusal gives. */
export const admittedSecretTexture = Arbitrary.all({
  secret: secretTexture,
  reason: textBetween(NAME_CHARS, 1, 20),
});

/** The secret of (y). */
export const admittedSecret = (texture: Drawn<typeof admittedSecretTexture>): string =>
  stampSecret(texture.secret);

/** The keys of (j) that are no text, as a tag made past the types may carry: what the build must refuse, each with what its refusal shows. */
export const ODD_KEYS: ReadonlyArray<{
  readonly id: string;
  readonly key: unknown;
  readonly shown: string;
}> = [
  { id: "a BigInt", key: 1n, shown: "1n" },
  { id: "a number", key: 7, shown: "7" },
  { id: "undefined", key: undefined, shown: "undefined" },
  { id: "a record", key: { name: "q" }, shown: "name" },
  { id: "a symbol", key: Symbol("odd"), shown: "odd" },
];

/** A tag of `RuleOne`'s kind whose key is `key`, made past the types, as a caller from JavaScript can make one. */
export const oddTag = (key: unknown): typeof RuleOne =>
  Object.assign(Object.create(RuleOne), { key });

/** The text a turning tag's key gives before it turns. */
export const TURNING_KEY = "@kalfa/ledger/test/Turning";

/** A tag of `RuleOne`'s kind made past the types whose key is a BigInt on its `turnAt`-th read and text on every other. */
export const turningTag = (turnAt: number): typeof RuleOne => {
  const reads = { count: 0 };

  return Object.defineProperty(Object.create(RuleOne), "key", {
    get: () => {
      reads.count += 1;

      return reads.count === turnAt ? 1n : TURNING_KEY;
    },
  });
};

/** An admission that scribbles on what it is handed: the body and metadata in place, and the stream, id and type set past the types. It lets every entry in. */
export const scribbler: LedgerAdmission = {
  admit: (entry) => {
    scribble(entry.body);
    scribble(entry.metadata);
    Reflect.set(entry, "stream", "scribbled");
    Reflect.set(entry, "id", "scribbled");
    Reflect.set(entry, "type", "Scribbled");

    return Result.void;
  },
};

/** An admission that refuses every entry with a reason that quotes its body: a package's own text, which the refusal carries and no span or log line holds. */
export const quoting: LedgerAdmission = {
  admit: (entry) => Result.fail(`refused: ${JSON.stringify(entry.body)}`),
};
