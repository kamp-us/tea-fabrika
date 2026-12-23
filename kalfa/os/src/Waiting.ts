import { type Line, type Range, read as parse, type Reply } from "@kalfa/fabsh";
import type { Sent } from "@kalfa/fabsh/terminal";
import type { Sender } from "@kalfa/identity";
import { child, EntryId, EntryName, type Ledger, type Transaction } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { ProcessLedger } from "@kalfa/program/ledger";
import { type Array, Effect, Equal, Option, Result, Schema } from "effect";

import { Lacking, sentence } from "./Fabsh.ts";
import { Read } from "./Read.ts";
import {
  type Call,
  fingerprint,
  type JobReply,
  Operation,
  Picked,
  type Submission,
} from "./RoutingLedger.ts";
import { failure, keyOf, type SendFailed, stamp } from "./Send.ts";
import { rows, strict } from "./TreeLedger.ts";

const stream = "os/waiting";
/**
 * A launch that has not left this computer, as its asker typed it. What the project had not told this computer by then is saved as
 * unknown, and such a launch is never sent.
 */
const Launch = Schema.Struct({
  prompt: Process.Id,
  path: Schema.NonEmptyString,
  line: Operation.cases.prepare.fields.line,
  room: Schema.Union([Read, Schema.Literal("unknown")]),
  selections: Schema.Union([Schema.Array(Picked), Schema.Literal("unknown")]),
});
export type Launch = typeof Launch.Type;
/** How a waiting launch ended. Each launch gets one, and it never changes. */
const Ending = Schema.TaggedUnion({
  canceled: {},
  dispatched: { send: ProcessLedger.Addressed.fields.send },
  refused: { why: Schema.Union([Lacking, Schema.Literals(["denied", "invalid"])]) },
  /** With no program, what changed is the room or the asker's access. */
  changed: { program: Schema.optionalKey(Schema.NonEmptyString) },
  uncertain: {},
});
export type Ending = typeof Ending.Type;
const Row = Schema.TaggedUnion({
  waiting: { reference: EntryId, launch: Launch },
  decision: { reference: EntryId, ending: Ending },
  /** The room showed its asker how the launch ended. */
  told: { reference: EntryId },
});
type Row = typeof Row.Type;
const decode = Schema.decodeUnknownSync(
  Schema.Struct({ row: Row, fingerprint: Schema.String }),
  strict,
);
export interface Waiting extends Launch {
  readonly reference: EntryId;
  /** `r7` is the seventh launch that waited on this computer. */
  readonly label: string;
  readonly senders: Array.NonEmptyReadonlyArray<Sender>;
  readonly ending?: Ending;
  readonly told?: true;
}
const idOf = ({ _tag, reference }: Row) =>
  _tag === "waiting" ? reference : child(EntryName.make(_tag), reference);

/** The program a launch names. */
const programOf = ({ source, entry }: Launch["line"]) => {
  const [node] = parse(source, entry).nodes;
  return node?._tag === "start" ? node.program.text : source;
};
/** Every program a launch uses: the one it starts and any it hands over as an argument. */
export const programsOf = ({ source, entry, choices }: Launch["line"]) => {
  const [node] = parse(source, entry).nodes;
  const names = new Set<string>();
  const add = (start: Pick<Extract<Line, { _tag: "start" }>, "program" | "args">) => {
    names.add(start.program.text);
    for (const { value } of start.args) {
      if ("start" in value) add(value.start);
      else if (choices.some(({ name }) => name === value.text)) names.add(value.text);
    }
  };
  if (node?._tag === "start") add(node);
  return [...names];
};
const jobOf = ({ source, entry }: Pick<Launch["line"], "source" | "entry">) => {
  const [node] = parse(source, entry).nodes;
  return node?._tag === "start" ? (node.alias ?? node.program).text : source;
};

const reasons = {
  denied: "you cannot use this room.",
  invalid: "the project could not accept this line.",
  occupied: "the name is taken.",
};
const how = (label: string) => "stop --request " + label;
const unsent = (item: Waiting, ending: Ending) => {
  const { label } = item;
  const no = (why: string) => label + " not sent · " + why;
  return Ending.match(ending, {
    dispatched: () => undefined,
    canceled: () => label + " canceled · nothing sent",
    refused: ({ why }) => no(why === "denied" || why === "invalid" ? reasons[why] : sentence(why)),
    changed: ({ program }) =>
      no((program ?? "the room or your access") + " changed. Run it again."),
    uncertain: () =>
      no(`the version of ${programOf(item.line)} was not known when you ran it. Run it again.`),
  });
};

export function waitingRequests(
  ledger: Ledger["Service"],
  writer: Effect.Effect<Ledger["Service"], unknown>,
  root: typeof Process.Id.Type,
  senders: Waiting["senders"],
) {
  /** The launches the project was asked about and has no room for yet. The others wait for the connection. */
  const roomless = new Set<EntryId>();
  const referenceOf = ({ prompt, line }: Pick<Launch, "prompt" | "line">) =>
    child(EntryName.make(prompt), keyOf({ issuer: root, local: line.id }));
  const history = (tx: Transaction) => {
    const items = new Map<EntryId, Waiting>();
    for (const saved of Result.getOrThrow(rows(tx, stream))) {
      const { row, fingerprint: hash } = decode(saved.body);
      const { reference } = row;
      const before = items.get(reference);
      const author = Option.getOrThrow(stamp(saved.metadata.identity)).senders;
      if (
        saved.id !== idOf(row) ||
        saved.type !== row._tag ||
        hash !== fingerprint(row) ||
        !Equal.equals(saved.metadata.writer, { _tag: "runner" }) ||
        (row._tag === "waiting"
          ? before || reference !== referenceOf(row.launch)
          : !before || !Equal.equals(before.senders, author))
      )
        throw new Error("invalid waiting request");
      items.set(
        reference,
        Row.match(row, {
          waiting: ({ launch }): Waiting => {
            const label = "r" + (items.size + 1);
            return { ...launch, reference, senders: author, label };
          },
          decision: ({ ending }): Waiting => ({ ...before!, ending }),
          told: (): Waiting => ({ ...before!, told: true }),
        }),
      );
    }
    return [...items.values()].filter((item) => Equal.equals(item.senders, senders));
  };
  const unavailable = (cause: unknown) => failure("unavailable", cause);
  const step = <A>(run: (tx: Transaction) => A) =>
    Effect.flatMap(writer, (runner) => runner.transaction((tx) => Result.try(() => run(tx)))).pipe(
      Effect.flatMap(Effect.fromResult),
      Effect.mapError(unavailable),
      Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
    );
  const list = ledger
    .transaction((tx) => Result.try(() => history(tx)))
    .pipe(
      Effect.flatMap(Effect.fromResult),
      Effect.mapError(unavailable),
      Effect.catchDefect((cause) => Effect.fail(unavailable(cause))),
    );
  const append = (tx: Transaction, row: Row) =>
    Result.getOrThrow(
      tx.append(stream, idOf(row), {
        type: row._tag,
        body: { row, fingerprint: fingerprint(row) },
      }),
    );
  const at = (tx: Transaction, reference: EntryId) =>
    history(tx).find((item) => item.reference === reference);
  /** The ending that was saved first stands. */
  const end = (reference: EntryId, ending: Ending) =>
    step((tx): Waiting => {
      const item = at(tx, reference)!;
      if (item.ending) return item;
      append(tx, { _tag: "decision", reference, ending });
      return { ...item, ending };
    });
  /** Both run in the transaction that saves the send, so a launch is never both canceled and sent. */
  const dispatch = (reference: EntryId) => {
    const ending = ({ send }: Call): Ending => ({ _tag: "dispatched", send });
    return {
      check: (tx: Transaction, call: Call): Result.Result<void, SendFailed> => {
        const item = at(tx, reference);
        return item && (!item.ending || Equal.equals(item.ending, ending(call)))
          ? Result.succeed(undefined)
          : Result.fail(failure("conflict"));
      },
      with: (tx: Transaction, call: Call) => {
        if (!at(tx, reference)?.ending)
          append(tx, { _tag: "decision", reference, ending: ending(call) });
      },
    };
  };
  const said = (item: Waiting) => ({
    id: "request:" + item.label,
    text: item.ending
      ? unsent(item, item.ending)
      : `waiting for ${roomless.has(item.reference) ? "room" : "connection"} · ${how(item.label)}`,
  });
  /** What the asker reads when the same launch is asked for again. */
  const reply = (item: Waiting, range: Range): Reply => {
    const { id, text } = said(item);
    if (text === undefined) return { _tag: "pending" };
    if (!item.ending) return { _tag: "pending", request: { id, text } };
    if (item.ending._tag === "canceled") return { _tag: "canceled", id, text };
    return refusal(item.ending._tag, text, range);
  };
  const refusal = (code: string, explanation: string, range: Range): Reply => ({
    _tag: "refused",
    fault: { code, range, related: [], explanation },
  });
  const tell = (reference: EntryId) =>
    step((tx) => {
      const item = at(tx, reference);
      if (item?.ending && !item.told) append(tx, { _tag: "told", reference });
    });
  return {
    list,
    end,
    dispatch,
    reply,
    roomless,
    find: (launch: Pick<Launch, "prompt" | "line">) =>
      Effect.map(list, (items) => items.find((i) => i.reference === referenceOf(launch))),
    save: (launch: Launch) =>
      step((tx): Waiting => {
        const reference = referenceOf(launch);
        const before = at(tx, reference);
        if (before) return before;
        append(tx, { _tag: "waiting", reference, launch });
        return at(tx, reference)!;
      }),
    cancel: (label: string, range: Range): Effect.Effect<Reply, SendFailed> =>
      Effect.gen(function* () {
        const mine = (yield* list).find((item) => item.label === label);
        if (!mine) return refusal("unknown-request", `No waiting request ${label}.`, range);
        const item = yield* end(mine.reference, { _tag: "canceled" });
        if (item.ending?._tag === "canceled") return reply(item, range);
        return item.ending?._tag === "dispatched"
          ? refusal("left", label + " already left · no process stopped", range)
          : refusal("ended", label + " already ended · nothing sent", range);
      }),
    /** The lines the asker's room shows now. The prompt the launch was typed in shows how it ended, and one other does. */
    lines: Effect.fnUntraced(function* (path: string, { room }: Read, prompt: Launch["prompt"]) {
      const shown: Shown[] = [];
      for (const item of yield* list) {
        // Another room may have the path by now. Its asker still looks there.
        if (item.path !== path && (item.room === "unknown" || item.room.room !== room)) continue;
        if (item.ending?._tag === "canceled" || (item.told && item.prompt !== prompt)) continue;
        const { id, text } = said(item);
        if (text === undefined) continue;
        shown.push({
          id,
          text,
          ...(item.ending && !item.told ? { told: tell(item.reference) } : {}),
        });
      }
      return shown;
    }),
    /** What request history shows of the launches that never left. */
    unsent: (read: Read, job?: string) =>
      Effect.map(list, (items) =>
        items.flatMap((item) => {
          const { id, text } = said(item);
          if (text === undefined) return [];
          // The room itself may be what changed, so such a launch shows in every room of its asker.
          const moved = item.ending?._tag === "changed" && item.ending.program === undefined;
          if (!moved && item.room !== "unknown" && item.room.room !== read.room) return [];
          if (job !== undefined && job !== jobOf(item.line)) return [];
          return [
            {
              id,
              source: item.line.source,
              detail: item.ending ? text : "Local pending · not sent yet · " + how(item.label),
            },
          ];
        }),
      ),
  };
}
/** One line for the asker. With `sent` it is the state of a start that left, and its id is the send that an answer names. */
export interface Shown {
  readonly id: string;
  readonly text: string;
  /** Only for an end that no prompt has printed yet. The prompt runs it once the line is on the screen, so a line is never lost, only said twice. */
  readonly told?: Effect.Effect<unknown, SendFailed>;
  readonly sent?: Pick<Sent, "source" | "since" | "end"> & {
    readonly local: Submission["local"];
    readonly connected: boolean;
    /** The row of its job is the answer, and comes by itself. */
    readonly answered: boolean;
  };
}
interface Left extends Pick<Sent, "source" | "since"> {
  readonly call: Call;
  /** The prompts that showed it. Each hears for itself how it ended. */
  readonly prompts: Set<Launch["prompt"]>;
  /** A row of its job came, so the row is the answer. */
  answered?: true;
  end?: Sent["end"];
  told?: true;
}
/**
 * The starts that left this computer, from the saved send to the project's answer. A receipt is no answer: the room has still to decide.
 * It is kept for as long as this computer's connection runs, longer than any prompt.
 */
export function sentStarts() {
  const starts = new Map<EntryId, Left>();
  /** Nothing while no connection was ever kept up here, since then nobody knows whether there is one. */
  let connected: boolean | undefined;
  const refuse = (send: EntryId, reason: keyof typeof reasons) => {
    const start = starts.get(send);
    if (!start || start.answered || start.end) return;
    const job = jobOf({ source: start.source, entry: "prompt" });
    start.end = { text: job + " not started · " + reasons[reason] };
  };
  const inRoom = ({ call }: Left, { project, room }: Read) =>
    call.checked?.room.project === project && call.checked.room.room === room;
  return {
    connection: (up: boolean) => {
      connected = up;
    },
    left: (call: Call, source: string, since: number) => {
      const key = keyOf(call.send);
      if (starts.has(key) || !call.checked) return;
      if (parse(source, "prompt").nodes[0]?._tag !== "start") return;
      starts.set(key, { call, source, since, prompts: new Set() });
    },
    refuse,
    /** What a request for job rows asks about. */
    open: (read: Read) =>
      [...starts].flatMap(([key, start]) =>
        inRoom(start, read) && !start.answered && (!start.end || start.end.quiet) ? [key] : [],
      ),
    heard: ({ rows, refused, started }: JobReply) => {
      for (const { job } of rows) {
        const start = job.send && starts.get(job.send);
        if (start) start.answered = true;
      }
      for (const { send, reason } of refused ?? []) refuse(send, reason);
      for (const send of started ?? []) {
        const start = starts.get(send);
        if (!start || start.answered) continue;
        const job = jobOf({ source: start.source, entry: "prompt" });
        start.end = { text: job + " started", quiet: true };
      }
    },
    lines: (read: Read, prompt: Launch["prompt"]): readonly Shown[] => {
      if (connected === undefined) return [];
      const shown: Shown[] = [];
      for (const [id, start] of starts) {
        const { call, source, since, prompts, end, answered, told } = start;
        if (!inRoom(start, read)) continue;
        // One that ended is news for the prompts that showed it, or else for the first that looks.
        if (!prompts.has(prompt) && (answered || told)) continue;
        prompts.add(prompt);
        const text = connected
          ? "sent, waiting for an answer"
          : "sent, waiting for connection · no need to type it again";
        const { local } = call.send;
        const over = end && !answered ? { end } : {};
        shown.push({
          id,
          text,
          sent: { local, connected, answered: !!answered, source, since, ...over },
          ...(end && !told
            ? {
                told: Effect.sync(() => {
                  start.told = true;
                }),
              }
            : {}),
        });
      }
      return shown;
    },
  };
}
/** What a prompt may do with the launches of its own asker that wait on this computer. */
export type Requests = Pick<ReturnType<typeof waitingRequests>, "list" | "cancel"> & {
  /** The lines the asker's room shows now: the launches that wait here, then the starts that left and have no answer. */
  readonly lines: (
    path: string,
    read: Read,
    prompt: Launch["prompt"],
  ) => Effect.Effect<readonly Shown[], SendFailed>;
  readonly sent: (
    prompt: Launch["prompt"],
  ) => Effect.Effect<
    readonly { readonly send: Call["send"]; readonly checked: NonNullable<Call["checked"]> }[],
    SendFailed
  >;
};
