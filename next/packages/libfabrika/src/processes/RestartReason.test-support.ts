// The supervisor's words, for each stand-in that plays it (runtime/internal/supervisor.ts). A restart's reason is a
// person's `restart` or the crash's own phase; a down's reason is the crash's phase, never `restart`. A stand-in writes
// its request, body or policy `satisfies` one of these types, so a wrong word fails tsc where it is written.
// A law whose subject is the manager's or the table's own handling of text (copying, bounds, refusal) may write any
// text: it plays no supervisor.
import * as fc from "fast-check";
import { ExitReason } from "./ExitReason.ts";
import type { Start } from "./Process.ts";

/** A crash's phase, as the supervisor's `crashReason` writes it: step, saved_letter or interrupted. */
export type CrashWord = Extract<ExitReason, { readonly _tag: "crashed" }>["phase"];

/** Each crash word, read from the schema so it cannot drift from it. */
export const CRASH_WORDS: ReadonlyArray<CrashWord> = ExitReason.cases.crashed.fields.phase.literals;

/** The supervisor's word for a restart: a person's `restart`, or the crash's own phase. */
export type RestartReason = "restart" | CrashWord;

/** The word a restart after `exit` gives: `restart` when a person asked or the life did not crash, else its phase. */
export const restartReason = (exit: ExitReason, asked: boolean): RestartReason =>
  asked
    ? "restart"
    : ExitReason.match(exit, {
        normal: (): RestartReason => "restart",
        shutdown: (): RestartReason => "restart",
        kill: (): RestartReason => "restart",
        crashed: ({ phase }) => phase,
      });

/** A `restarted` fact's body as a stand-in writes it. */
export type RestartedBody = {
  readonly process: string;
  readonly after: string;
  readonly name: string;
  readonly reason: RestartReason;
  readonly build: string;
};

/** A `down` fact's body as a stand-in writes it. */
export type DownBody = {
  readonly process: string;
  readonly reason: CrashWord;
  readonly crashes: number;
  readonly until: number;
};

/** A `down` call's policy as a stand-in passes it. */
export type DownPolicy = Omit<DownBody, "process">;

/** An `again` request as a stand-in makes it. */
export type RestartRequest = Omit<Parameters<typeof Start.cases.again.make>[0], "reason"> & {
  readonly reason: RestartReason;
};

// The compatibility laws keep their own word oracle and the ProcessTextCaps bound.
const REASON_CAP = 256;

export const legacyReasons = fc
  .string({
    minLength: 1,
    maxLength: REASON_CAP,
    size: "max",
    unit: fc.integer({ min: 0, max: 0xffff }).map((unit) => String.fromCharCode(unit)),
  })
  .filter((reason) => !["restart", "step", "saved_letter", "interrupted"].includes(reason));

export const legacyReasonExamples = ["x", "x".repeat(REASON_CAP), " Other / é "];

export const overlongReasons = fc.string({ minLength: REASON_CAP + 1, maxLength: REASON_CAP * 4, size: "max" });

/** Each invalid shape, including absence when JSON-encoded. */
export const invalidReasons = (overlong: string): ReadonlyArray<string | number | undefined> => [
  "",
  "x".repeat(REASON_CAP + 1),
  undefined,
  42,
  overlong,
];
