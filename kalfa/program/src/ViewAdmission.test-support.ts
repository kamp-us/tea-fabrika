// What the inbox admission's laws share: (b) inbox bodies for a program, (c) facts histories for a name, (p) a facts stream longer than
// one page, (d) the streams an append may name, and a plain model of the admission's answer that reads the drawn kinds, not the admission's code. Every helper runs on the memory
// ledger.
import { EntryId, type RemoteLedger, Revision } from "@kalfa/ledger";
import { Arbitrary, Effect, Option, Schema, Stream } from "effect";

import { Process } from "./index.ts";
import { ProcessLedger } from "./ledger.ts";
import { type ListedName, PROGRAMS, pick } from "./ViewPrograms.test-support.ts";

type Service = RemoteLedger["Service"];

// ---- (c) facts histories

/** The programs a fact may name: the listed ones, and one no list holds. */
const FACT_PROGRAMS = ["board", "watch", "quiet", "stranger"] as const;

type FactProgram = (typeof FACT_PROGRAMS)[number];

/** (c) The kinds of facts history a name may have. */
/**
 * `unreadable` is one entry no fact reads; `mixed` hides one between two good `started` facts, so a reader that skips it would still find a
 * program. Either refuses: a facts stream that does not read names no program (fail closed).
 */
const HISTORIES = ["none", "started", "reused", "ended", "unreadable", "mixed"] as const;

type History = (typeof HISTORIES)[number];

/** (c) One drawn history: its kind, and the programs its `started` facts name, oldest first. */
interface Facts {
  readonly kind: History;
  readonly first: FactProgram;
  readonly second: FactProgram;
}

const histories: Arbitrary.Arbitrary<Facts> = Arbitrary.all({
  kind: pick(HISTORIES),
  first: pick(FACT_PROGRAMS),
  second: pick(FACT_PROGRAMS),
});

/** The program the admission finds for a history: its newest `started`, or none when it has none or holds an entry no fact reads. */
export const newestProgram = (facts: Facts): Option.Option<FactProgram> => {
  switch (facts.kind) {
    case "none":
    case "unreadable":
    case "mixed":
      return Option.none();
    case "started":
    case "ended":
      return Option.some(facts.first);
    case "reused":
      return Option.some(facts.second);
  }
};

const encodeFact = Schema.encodeSync(Schema.toCodecJson(ProcessLedger.Fact));

/** Writes a history's facts to `processes/<name>`, as the registry writes them: type the tag, body the fact's JSON form. */
export const writeFacts = (ledger: Service, name: string, facts: Facts) =>
  Effect.gen(function* () {
    const stream = `processes/${name}`;
    const started = (n: number, program: string) =>
      ProcessLedger.Started.make({
        pid: Process.Pid.make(`pid-${n}`),
        process: Process.Name.make(name === "" ? "x" : name),
        program,
        place: Process.Place.make("a"),
        journal: `j-${n}`,
      });
    const exited = (n: number) =>
      ProcessLedger.Exited.make({ pid: Process.Pid.make(`pid-${n}`), reason: { _tag: "normal" } });
    const write = (id: string, fact: typeof ProcessLedger.Fact.Type) =>
      ledger.append(stream, EntryId.make(id), { type: fact._tag, body: encodeFact(fact) });

    switch (facts.kind) {
      case "none":
        return;
      case "started":
        yield* write("s-1", started(1, facts.first));
        return;
      case "ended":
        yield* write("s-1", started(1, facts.first));
        yield* write("e-1", exited(1));
        return;
      case "reused":
        yield* write("s-1", started(1, facts.first));
        yield* write("e-1", exited(1));
        yield* write("s-2", started(2, facts.second));
        return;
      case "unreadable":
        yield* ledger.append(stream, EntryId.make("s-1"), {
          type: "started",
          body: { started: "not a fact" },
        });
        return;
      case "mixed":
        yield* write("s-1", started(1, facts.first));
        yield* ledger.append(stream, EntryId.make("s-bad"), {
          type: "started",
          body: { started: "not a fact" },
        });
        yield* write("s-2", started(2, facts.second));
        return;
    }
  }).pipe(Effect.orDie);

// ---- (p) a facts stream longer than one page

/** How many entries a page holds under the default limit: the Ledger's page is 4,000,000 counted bytes over `limits.bytes`, 2,000,000. */
export const DEFAULT_PAGE = 2;

/**
 * (p) Writes `lives` started and exited facts of `stranger` to `processes/<name>`, then `quiet` rows that are no `started` (an `ended` of the last life, under
 * `quiet` ids), then one `started` of `newest`. The quiet run after the last `exited` is at least two pages less one long, so a walk that asks for `started`
 * meets at least one whole page with no entry and a `next`; the newest `started` lies past the first page.
 */
export const writeLongFacts = (
  ledger: Service,
  name: string,
  lives: number,
  quiet: number,
  newest: FactProgram,
) =>
  Effect.gen(function* () {
    const stream = `processes/${name}`;
    const write = (id: string, fact: typeof ProcessLedger.Fact.Type) =>
      ledger.append(stream, EntryId.make(id), { type: fact._tag, body: encodeFact(fact) });
    const started = (n: number, program: string) =>
      ProcessLedger.Started.make({
        pid: Process.Pid.make(`pid-${n}`),
        process: Process.Name.make(name),
        program,
        place: Process.Place.make("a"),
        journal: `j-${n}`,
      });

    for (let n = 1; n <= lives; n += 1) {
      yield* write(`s-${n}`, started(n, "stranger"));
      yield* write(
        `e-${n}`,
        ProcessLedger.Exited.make({
          pid: Process.Pid.make(`pid-${n}`),
          reason: { _tag: "normal" },
        }),
      );
    }

    for (let n = 1; n <= quiet; n += 1) {
      yield* write(`q-${n}`, ProcessLedger.Ended.make({ pid: Process.Pid.make(`pid-${lives}`) }));
    }

    yield* write(`s-${lives + 1}`, started(lives + 1, newest));
  }).pipe(Effect.orDie);

// ---- (d) streams

/** (d) The names a history is kept under: plain, with `/` and `:` in them, and the empty name. */
const NAMES = ["board-1", "ada/scout", "tracker:1", ""] as const;

/** (d) The kinds of stream an append names: an inbox, and streams that only look like one. */
export const STREAMS = ["inbox", "journal", "processes", "inboxes", "xinbox", "bare"] as const;

export type StreamKind = (typeof STREAMS)[number];

/** The stream of a kind for a name. `bare` is `inbox` with no slash and no name. */
export const streamOf = (kind: StreamKind, name: string): string =>
  kind === "bare" ? "inbox" : kind === "inbox" ? `inbox/${name}` : `${kind}/${name}`;

// ---- (b) inbox bodies

/** (b) The kinds of body an inbox append carries. */
const BODIES = [
  "fitting",
  "unknown-tag",
  "missing-field",
  "wrong-type",
  "bad-date",
  "null",
  "number",
  "array",
  "timeout",
  "down",
] as const;

type BodyKind = (typeof BODIES)[number];

/** (b) The bodies of every kind but `fitting`, which is drawn from the program's own inputs. */
const fixedBody = (kind: Exclude<BodyKind, "fitting">): Schema.Json => {
  switch (kind) {
    case "unknown-tag":
      return { _tag: "deleteAll" };
    case "missing-field":
      return { _tag: "open" };
    case "wrong-type":
      return { _tag: "open", issue: "seven" };
    case "bad-date":
      return { _tag: "snooze", until: "not a date" };
    case "null":
      return null;
    case "number":
      return 7;
    case "array":
      return [{ _tag: "refresh" }];
    case "timeout":
      return { _tag: "timeout", ref: "r-1", at: "2026-12-04T00:00:00.000Z" };
    case "down":
      return { _tag: "down", ref: "r-1", process: "a", reason: { _tag: "noproc" } };
  }
};

/** A program's inputs schema by its name, or none: `stranger` is listed nowhere, and `quiet` reads nothing. */
const inputsOf = (program: FactProgram) => PROGRAMS.find((one) => one.name === program)?.inputs;

/** (b) A fitting body for a listed program that reads: one of its own inputs, drawn, in its JSON form. */
export const fittingBodies = (program: ListedName): Arbitrary.Arbitrary<Schema.Json> => {
  const inputs = inputsOf(program);

  return inputs === undefined
    ? Arbitrary.Constant({ _tag: "refresh" })
    : Arbitrary.schema(inputs).pipe(Arbitrary.map(Schema.encodeSync(Schema.toCodecJson(inputs))));
};

/** The model's answer: whether the program whose name a fact gives reads this body, and the body is no timeout. */
export const readsBody = (program: FactProgram, body: Schema.Json): boolean => {
  const inputs = inputsOf(program);

  if (inputs === undefined) {
    return false;
  }

  const read = Schema.decodeUnknownOption(Schema.toCodecJson(inputs))(body);

  return Option.isSome(read) && !Schema.is(Process.Timeout)(read.value);
};

/**
 * One drawn admission case: the programs listed, the history, the name, and a fitting body for the program the history names newest when it
 * reads, else for a drawn one, so a fitting body meets its own program often. A law appends every body kind (b) to every stream kind (d).
 */
export const cases = Arbitrary.all({
  listed: Arbitrary.array(pick(["board", "watch", "quiet"] as const), {
    minLength: 1,
    maxLength: 3,
  }),
  facts: histories,
  name: pick(NAMES),
  fitFor: pick(["board", "watch"] as const),
}).pipe(
  Arbitrary.flatMap((drawn) => {
    const newest = Option.getOrUndefined(newestProgram(drawn.facts));
    const own = newest === "board" || newest === "watch" ? newest : drawn.fitFor;

    return fittingBodies(own).pipe(Arbitrary.map((fitting) => ({ ...drawn, fitting })));
  }),
);

/** Each body kind's body for a case: the drawn fitting one, and the fixed others. */
export const bodiesOf = (
  fitting: Schema.Json,
): ReadonlyArray<{ readonly kind: BodyKind; readonly json: Schema.Json }> =>
  BODIES.map((kind) => ({ kind, json: kind === "fitting" ? fitting : fixedBody(kind) }));

/** Every entry of a stream, oldest first. */
export const countOf = (ledger: Service, stream: string) =>
  Stream.runCount(ledger.read(stream, Revision.make(0))).pipe(Effect.orDie);
