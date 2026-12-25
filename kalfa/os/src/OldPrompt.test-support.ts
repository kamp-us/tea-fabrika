import type { ProjectId, Sender } from "@kalfa/identity";
import { EntryId, Ledger, Position } from "@kalfa/ledger";
import { Process, Program } from "@kalfa/program";
import { type Array, Context, Effect, Schema } from "effect";

import { projectWriter, stamped } from "./Writers.ts";

/**
 * What a laptop of the build before typed lines (`8c089939c`) does with a reply that carries the rows of jobs. It is a copy on purpose. A
 * change to the live reply or its drawing must not change this one, since nobody can change what is installed already.
 */
const Row = Schema.Struct({
  source: Process.Id,
  occurrence: Schema.NonEmptyString,
  position: Position,
  at: Schema.Int,
  job: Schema.Struct({
    id: Process.Id,
    name: Schema.NonEmptyString,
    starter: Schema.NonEmptyString,
    send: Schema.optionalKey(Schema.String),
  }),
  text: Schema.String,
  result: Schema.optionalKey(Schema.Literals(["running", "passed", "failed", "canceled"])),
  step: Schema.optionalKey(Schema.NonEmptyString),
  question: Schema.optionalKey(Schema.Literal(true)),
});
const Reply = Schema.Struct({
  rows: Schema.Array(Row),
  after: Schema.Struct({
    through: Position,
    jobs: Schema.Array(
      Schema.Struct({ target: Process.Id, after: Schema.optionalKey(Program.DeliveryId) }),
    ),
  }),
  more: Schema.Boolean,
  refused: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ send: Schema.String, reason: Schema.Literals(["occupied", "invalid"]) }),
    ),
  ),
  started: Schema.optionalKey(Schema.Array(Schema.String)),
});
const jobLine = (
  pin: { readonly project: string; readonly room: string },
  row: typeof Row.Type,
) => ({
  ...(row.result
    ? { _tag: "step", result: row.result, ...(row.step ? { step: row.step } : {}) }
    : { _tag: row.question ? "question" : "notice" }),
  project: pin.project,
  room: pin.room,
  id: JSON.stringify(["job", row.source, row.occurrence]),
  at: row.at,
  senders: [{ id: row.job.id, name: row.job.name, starter: row.job.starter }],
  text: row.text,
});
const decode = Schema.decodeUnknownSync(Reply, { onExcessProperty: "error" });
export const older = {
  decode,
  jobLine,
  /** How that prompt reads the history: it goes on while a reply is full and opened a job. */
  pull: Effect.fnUntraced(function* <E, R>(
    ask: (after?: typeof Reply.Type.after) => Effect.Effect<unknown, E, R>,
  ) {
    const rows: (typeof Row.Type)[] = [];
    let place: typeof Reply.Type.after | undefined;
    for (let asked = 1; ; asked++) {
      const reply: typeof Reply.Type = decode(yield* ask(place));
      const { rows: found, after, more } = reply;
      rows.push(...found);
      const opened = place?.through !== after.through;
      place = after;
      if (!(more && opened)) return { rows, asked, place };
    }
  }),
};

/**
 * What an opening of a project saves before any process starts and before any line is taken: the build of its runner, and then the one of its
 * start file when it has one. `node.ts` writes the first and `ProjectStart.ts` the second, each as itself.
 */
export const opening = Effect.fnUntraced(function* (
  ledger: Ledger["Service"],
  project: ProjectId,
  senders: Array.NonEmptyReadonlyArray<Sender>,
  versions: { readonly runner: string; readonly startup?: string | undefined },
) {
  const registration = "/bin/runner";
  const { runner, startup } = versions;
  const own = { registration, version: runner };
  const row = (version: string) => ({
    type: "code.loaded",
    body: { _tag: "code.loaded", registration, version },
  });
  const key = () => EntryId.make(crypto.randomUUID());
  const host = yield* stamped(Context.make(Ledger, ledger), senders, own);
  yield* host.runner.append("os/code", key(), row(runner));
  if (startup === undefined) return;
  const other = yield* projectWriter(ledger, project, { registration, version: startup });
  yield* other.append("os/code", key(), row(startup));
});
