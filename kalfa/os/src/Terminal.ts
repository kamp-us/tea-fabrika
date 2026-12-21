import { NodeTerminal } from "@effect/platform-node";
import { run, type Row } from "@kalfa/fabsh/terminal";
import { Sender } from "@kalfa/identity";
import type { Program } from "@kalfa/program";
import { Effect, Equal, Queue, Stream, Terminal } from "effect";

import { Reader, readersOf } from "./Access.ts";
import type { fabsh } from "./Fabsh.ts";
import type { Read } from "./Read.ts";
import { PostRow } from "./RoutingLedger.ts";
import { keyOf } from "./Send.ts";

type Reply = typeof Program.FollowReply.Type;
type Event = Extract<Extract<Reply, { changes: unknown }>["changes"][number], { _tag: "event" }>;
type Step = typeof import("@kalfa/fabsh/terminal").Row.cases.step.Type;
type Shell = Pick<ReturnType<typeof fabsh>, "prompt">;

/** The authorized observer supplies attribution and meaning for each occurrence it can show. */
export type Update = void | {
  readonly read: Read;
  readonly reply: Reply;
  readonly describe: (
    event: Event,
  ) => (Pick<Step, "senders" | "at" | "text"> & { readonly result?: Step["result"] }) | undefined;
};
const human = (id: string) => ({ id, name: id, starter: id });
const identity = (read: Read) => JSON.stringify(read.readers);
const authors = (author: PostRow["author"]) =>
  Sender.guards.agent(author)
    ? ([
        human(author.actsFor),
        { id: author.id, name: author.name, starter: author.actsFor },
      ] as const)
    : ([human(author.actsFor)] as const);

function posts(pin: Read, row: PostRow, answered: boolean): Row[] {
  if (row.room !== pin.room) return [];
  const fields = {
    project: pin.project,
    room: pin.room,
    id: "post:" + keyOf(row.send),
    at: row.sentAt,
  };
  const reader = identity(pin);
  if (PostRow.guards.posted(row)) {
    if (row.removed !== undefined || row.words === undefined)
      return [{ ...fields, _tag: "removed" }];
    return [{ ...fields, _tag: "talk", text: row.words, senders: authors(row.author) }];
  }
  if (!Equal.equals(pin.readers[0], readersOf([row.author])[0])) return [];
  if (PostRow.guards.pending(row)) return [{ ...fields, _tag: "pending", reader }];
  if (answered) return [];
  return [
    {
      ...fields,
      _tag: "refusal",
      text: PostRow.guards.notPosted(row) ? "Message not posted." : "Posting denied.",
      reader,
    },
  ];
}

function occurrences(pin: Read, update: Update): Row[] {
  if (!update || !Equal.equals(update.read, pin) || !("changes" in update.reply)) return [];
  const rows: Row[] = [];
  for (const change of update.reply.changes) {
    if (!("event" in change)) continue;
    const description = update.describe(change);
    if (!description) continue;
    const id = JSON.stringify([change.source, change.occurrence]);
    const fields = { ...description, project: pin.project, room: pin.room, id };
    rows.push(
      description.result
        ? { ...fields, _tag: "step", result: description.result }
        : { ...fields, _tag: "notice" },
    );
  }
  return rows;
}

export const inTerminal = Effect.fnUntraced(function* (
  shell: Shell,
  path: string,
  updates: Stream.Stream<Update>,
) {
  const prompt = yield* shell.prompt(path);
  const { pin, read, answered } = yield* prompt.display;
  const refresh = yield* Queue.unbounded<void>();
  const wakes = Stream.succeed<Update>(undefined).pipe(
    Stream.concat(Stream.merge(updates, Stream.fromQueue(refresh))),
  );
  const permitted = Effect.map(read, (snapshot) =>
    snapshot.flatMap((row) => posts(pin, row, answered(row.send.issuer, row.send.local))),
  );
  const rows = wakes.pipe(
    Stream.mapEffect((update) =>
      permitted.pipe(
        Effect.map((visible) => [...visible, ...occurrences(pin, update)]),
        // A temporary outage leaves the local line available for a fresh Enter.
        // Never show an event while the authority cannot check this reader.
        Effect.catchTag("SendFailed", (cause) =>
          cause.connection?.reason === "temporary" ? Effect.succeed([]) : Effect.fail(cause),
        ),
      ),
    ),
    Stream.flattenIterable,
  );
  const senders = pin.readers.map((actor) =>
    Reader.match(actor, {
      human: ({ id }) => human(id),
      agent: ({ id, owner }) => ({ id, name: id, starter: owner }),
    }),
  );
  yield* run(
    {
      project: pin.project,
      room: pin.room,
      label: path.split("/").at(-1) || "/",
      reader: identity(pin),
      finalRead: permitted,
      senders: [senders[0]!, ...senders.slice(1)],
      submit: (source, id) =>
        prompt.line(source, id).pipe(Effect.tap(() => Queue.offer(refresh, undefined))),
    },
    rows,
  );
}, Effect.scoped);

export const terminal = Effect.fnUntraced(function* (
  shell: Shell,
  path: string,
  updates: Stream.Stream<Update>,
) {
  const service = yield* NodeTerminal.make(() => false);
  yield* inTerminal(shell, path, updates).pipe(Effect.provideService(Terminal.Terminal, service));
}, Effect.scoped);
