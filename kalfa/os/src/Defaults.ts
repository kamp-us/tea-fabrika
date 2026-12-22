/** An argument a start leaves out is asked for once, on the computer whose project accepted the answer, and saved with what was asked. */
import type { Traced } from "@kalfa/fabsh";
import { child, EntryId, EntryName, type Transaction } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { Equal, Option, Result, Schema } from "effect";

import { childName } from "./Bindings.ts";
import { rows, strict } from "./TreeLedger.ts";
import { ProgramVersion } from "./version.ts";

/** Where the project's accepted start files are. Only the project's own runner writes there. */
export const startup = "os/startup";
/** Where each default a job read is saved. Only a runner writes there. */
export const DEFAULTS = "os/defaults";

/** Where an answer came from. It names no file, line or person. */
const Source = Schema.Literals([
  "start flag",
  "project environment",
  "project file",
  "declared default",
]);
const Question = {
  /** The program that answers, the version of it the answer is for, and the operation. */
  program: Schema.NonEmptyString,
  version: ProgramVersion,
  operation: Schema.NonEmptyString,
};
const Answer = Schema.Struct({ ...Question, answer: Schema.Json, source: Source });
/** What the project's programs answer, accepted with a start file. Two versions of one program may each have an answer. */
export const Answers = Schema.Array(Answer).check(
  Schema.makeFilter(
    (answers) =>
      new Set(answers.map((a) => JSON.stringify([a.program, a.version, a.operation]))).size ===
        answers.length || "one answer for each program, version and operation",
  ),
);
export type Answers = typeof Answers.Type;

const Activated = Schema.Struct({
  record: Schema.Struct({
    file: Schema.Struct({ request: EntryId }),
    answers: Schema.optionalKey(Answers),
  }),
});
const readActivated = Schema.decodeUnknownResult(Activated);
/**
 * The project's latest activation: its id and the answers accepted with it, both from the one row. None before the first. The answers are
 * absent when that start file was accepted with none.
 */
export const latestActivation = (tx: Pick<Transaction, "read" | "head">) =>
  Result.gen(function* () {
    const row = (yield* rows(tx, startup)).findLast(({ type }) => type === "activated");
    if (!row) return undefined;
    const { file, answers } = (yield* readActivated(row.body)).record;
    return { activation: file.request, ...(answers && { answers }) };
  });

const { to: To } = ProcessLedger.Addressed.fields;
/** A default a job read: what it asked, whom and for whom, and the answer it got. */
const DefaultRead = Schema.Struct({
  request: Schema.Struct({
    /** The job the answer is for. */
    from: To,
    send: EntryId,
    /** Who asked first. A later try checks its own sender. */
    sender: Program.Metadata,
    arg: Schema.NonEmptyString,
    /** Who held the role at the first read. */
    to: To,
    ...Question,
  }),
  answer: Schema.Json,
  source: Source,
  /** The activation whose answer this is. */
  activation: EntryId,
});
type DefaultRead = typeof DefaultRead.Type;
const readDefault = Schema.decodeUnknownOption(DefaultRead, strict);
const saveDefault = Schema.encodeSync(Schema.toCodecJson(DefaultRead));

/** A default a job took, as its own state keeps it: the answer, and the row that proves it. */
export const Pinned = Schema.Struct({
  arg: Schema.NonEmptyString,
  role: Schema.NonEmptyString,
  answer: Schema.Json,
  source: Source,
  send: EntryId,
  activation: EntryId,
});
export type Pinned = typeof Pinned.Type;

/** The one id of a job's read of an argument. It comes from the job alone, so a try from any later turn finds the first one's row. */
const sendOf = (job: typeof Process.Id.Type, arg: string) =>
  child(EntryName.make("default-" + arg), EntryId.make(job));

/** One argument a job asks for. */
export interface Asked extends Pick<DefaultRead["request"], "to" | "program" | "version"> {
  readonly arg: string;
  readonly role: string;
  readonly operation: string;
  /** Whether the argument takes this answer. */
  readonly takes: (answer: Schema.Json) => boolean;
}
type Unanswered = "access" | "elsewhere" | "empty" | "unheard" | "unfit" | "conflict";

/**
 * Read every default a job left out, in one transaction. Whoever asks now must have access before a saved row is even looked for. A
 * saved row answers the same question again. Without one, the latest activation answers, and all rows are saved before the job hears.
 */
export function readDefaults(
  tx: Transaction,
  from: typeof To.Type,
  sender: Program.Metadata,
  asked: readonly Asked[],
  permits: (room: string) => boolean,
): Result.Result<
  readonly Pinned[],
  { readonly arg: string; readonly cause: Unanswered; readonly program: string }
> {
  const found: { row: DefaultRead; role: string; saved: boolean }[] = [];
  for (const { arg, role, takes, operation, program, version, to } of asked) {
    const refuse = (cause: Unanswered) => Result.fail({ arg, cause, program });
    if (!permits(to.room)) return refuse("access");
    if (to.computer !== from.computer) return refuse("elsewhere");
    const send = sendOf(from.id, arg);
    const question = { from, send, arg, program, version, operation };
    const old = tx.get(DEFAULTS, send);
    if (Option.isSome(old)) {
      const row = Option.getOrUndefined(readDefault(old.value.body));
      if (!row) return refuse("conflict");
      const { sender: _sender, to: _to, ...before } = row.request;
      if (!Equal.equals(before, question) || !takes(row.answer)) return refuse("conflict");
      found.push({ row, role, saved: true });
      continue;
    }
    const latest = Result.getOrThrow(latestActivation(tx));
    if (!latest?.answers) return refuse("empty");
    const { activation, answers } = latest;
    const given = answers.find(
      (a) => a.program === program && a.version === version && a.operation === operation,
    );
    if (!given && !answers.some((a) => a.program === program)) return refuse("unheard");
    if (!given || !takes(given.answer)) return refuse("unfit");
    const { answer, source } = given;
    const row = { request: { ...question, sender, to }, answer, source, activation };
    found.push({ row, role, saved: false });
  }
  for (const { row, saved } of found)
    if (!saved)
      Result.getOrThrow(
        tx.append(DEFAULTS, row.request.send, { type: "default", body: saveDefault(row) }),
      );
  return Result.succeed(
    found.map(({ row: { request, answer, source, activation }, role }) => ({
      arg: request.arg,
      role,
      answer,
      source,
      send: request.send,
      activation,
    })),
  );
}

/**
 * Why a program that a start line's `with` chose for a role cannot answer the defaults asked of it, or none when it can. The project accepts
 * answers of its own programs, so a job would find nothing there. A default the line or a called script's own call gives a value for asks
 * nobody, and the program the script means by itself is asked by the job. Ask this only for a sender who may use the chosen process.
 */
export function unaccepted(
  tx: Transaction,
  uses: ReadonlyArray<Traced>,
  args: object,
  role: string,
  by: string,
  { registration, version }: { readonly registration: string; readonly version: string },
): string | undefined {
  for (const use of uses) {
    if ("need" in use || use.role !== role || use.choice._tag !== "outstanding") continue;
    if (use.requirement.program === registration) continue;
    const step = use.path.at(-1);
    for (const { arg, operation, given } of use.defaults ?? []) {
      if (given || (use.path.length === 0 && Object.hasOwn(args, arg))) continue;
      const accepted = Result.getOrThrow(latestActivation(tx))?.answers ?? [];
      if (
        !accepted.some(
          (a) => a.program === registration && a.version === version && a.operation === operation,
        )
      )
        // A line can give only its own arguments, so a called script's is named with its step.
        return (
          `@${by} has no accepted answer for ${operation}, so ` +
          (step
            ? `--${arg} of ${step.step ?? step.program.split("/").at(-1)} cannot ask it.`
            : `--${arg} cannot ask it. Supply --${arg}.`)
        );
    }
  }
  return undefined;
}

/** The default a job took for this argument, once its first step has started. Until then it may still be refused, so nothing is shown. */
export function takenDefault(
  tx: Pick<Transaction, "get" | "head">,
  job: typeof Process.Id.Type,
  arg: string,
) {
  const first = ProcessLedger.streamOf(childName(job, 0));
  if (tx.head(first).revision === 0) return undefined;
  return Option.getOrUndefined(
    Option.flatMap(tx.get(DEFAULTS, sendOf(job, arg)), (row) => readDefault(row.body)),
  );
}

/** Why an argument got no default, and what to do. Without access it says nothing about the settings, not even whether there are any. */
export const unanswered = (arg: string, cause: Unanswered, program: string): string =>
  ({
    access: `Cannot get the default for --${arg}. Supply --${arg} or ask for access.`,
    elsewhere: `The default for --${arg} is on another computer. Supply --${arg}.`,
    empty: `The project has no accepted settings yet. Supply --${arg}.`,
    unheard: `The project has no accepted answer from ${program}. Supply --${arg}.`,
    unfit: `The project's accepted settings do not fit this script's version. Supply --${arg}.`,
    conflict: `The saved default for --${arg} belongs to another request. Start again and supply --${arg}.`,
  })[cause];

/** How a job ends when an argument it left out has no default to take. The log says which one and why. */
export const DefaultRefused = { _tag: "defect", class: "DefaultRefused" } as const;
