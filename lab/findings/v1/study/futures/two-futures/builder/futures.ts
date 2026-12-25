/**
 * Two futures of a live notebook. A preview is a copy of the saved folder with the proposed code running on it.
 * The original keeps taking messages. Adoption restarts the original's folder under the new code and plays the
 * preview's messages again, under their own ids.
 *
 * The programs here are copies of `Notes` from `candidate2/pages.ts`, without its three libraries (a choice made for
 * time: undo, audit and search are not what this study asks about).
 */
import { cpSync, readFileSync } from "node:fs";

import { Effect, Schema } from "effect";
import { Rpc, RpcGroup } from "effect/rpc";

import * as Sequence from "../../../../../../candidates/joined/lib/Sequence.ts";
import { Program, State } from "../../../../candidate2/kalfa.ts";
import { flat, folder, open } from "../../../../test/kit.ts";

const Note = Schema.Struct({
  id: Schema.Int,
  text: Schema.String,
  archived: Schema.Boolean,
  pinned: Schema.optionalKey(Schema.Boolean),
  spelling: Schema.optionalKey(Schema.String),
});
const List = Schema.Array(Note);
export class Missing extends Schema.TaggedError<Missing>()("Missing", { id: Schema.Int }) {}

/** The outside spell checker: an inert recorder. It only counts. */
export const checker = { requests: [] as Array<string> };

const save = Rpc.make("save", { payload: { text: Schema.String }, success: Note });
const archive = Rpc.make("archive", { payload: { id: Schema.Int }, success: Note, error: Missing });
const pin = Rpc.make("pin", { payload: { id: Schema.Int }, success: Note, error: Missing });
const contract = (...more: ReadonlyArray<typeof pin>) =>
  Program.make("notes", {
    inputs: RpcGroup.make(save, archive, ...more),
    outputs: { active: List },
  });
export const Original = contract();
export const WithPin = contract(pin);

type Kind = "original" | "A" | "B";
const layer = (kind: Kind) =>
  (kind === "A" ? WithPin : Original).toLayer(
    Effect.gen(function* () {
      const notes = yield* State.make("notes", { schema: List, defaultValue: () => [] });
      const ids = yield* Sequence.make("note-ids");
      const live = Effect.map(State.get(notes), (all) => all.filter((note) => !note.archived));
      const mark = (id: number, change: object) =>
        Effect.gen(function* () {
          const note = (yield* live).find((each) => each.id === id);
          if (note === undefined) return yield* new Missing({ id });
          yield* State.update(notes, (all) =>
            all.map((each) => (each.id === id ? { ...each, ...change } : each)),
          );
          return { ...note, ...change };
        });
      return {
        outputs: {
          // Proposal A: pinned notes come first.
          active: Effect.map(live, (all) => [
            ...all.filter((note) => note.pinned === true),
            ...all.filter((note) => note.pinned !== true),
          ]),
        },
        reads: {},
        inputs: {
          save: Effect.fnUntraced(function* ({ text }: { readonly text: string }) {
            // Proposal B: ask the outside checker, from inside the step.
            const spelling =
              kind === "B"
                ? yield* Effect.sync(() => (checker.requests.push(text), "ok"))
                : undefined;
            const note = {
              id: yield* ids.next,
              text,
              archived: false,
              ...(spelling === undefined ? {} : { spelling }),
            };
            yield* State.update(notes, (all) => [...all, note]);
            return note;
          }),
          archive: ({ id }: { readonly id: number }) => mark(id, { archived: true }),
          ...(kind === "A"
            ? { pin: ({ id }: { readonly id: number }) => mark(id, { pinned: true }) }
            : {}),
        },
      } as never;
    }) as never,
  );

const run = (dir: string, kind: Kind) => open(dir, kind === "A" ? WithPin : Original, layer(kind));
/** A preview: a fork of the saved record. This is the step beyond a worktree. */
const fork = (dir: string) => {
  const copy = folder();
  cpSync(dir, copy, { recursive: true });
  return copy;
};
type Move = { in?: string; id: string; input: string; payload: object };
const texts = (list: ReadonlyArray<any>) =>
  list.map(
    (n) => `${n.id}:${n.text}${n.pinned ? " (pinned)" : ""}${n.spelling ? " (checked)" : ""}`,
  );

export const play = async (say: (line: string) => void = () => {}) => {
  checker.requests.length = 0;
  const input = JSON.parse(readFileSync(new URL("../input.json", import.meta.url), "utf8"));
  const dir = folder();
  let original = await run(dir, "original");
  for (const m of input.start as Array<Move>) {
    await original.ask(m.input, m.payload, m.id);
    say(`original  ${m.id} ${m.input} ${flat(m.payload)}`);
  }
  // Open both previews. The original is stopped for the copy and started again at once (see REPORT: no live fork).
  await original.stop();
  const dirA = fork(dir);
  const dirB = fork(dir);
  original = await run(dir, "original");
  let a = await run(dirA, "A");
  let b = await run(dirB, "B");
  say("fork      preview A and preview B opened on copies of the folder");
  const sentToA: Array<Move> = [];
  for (const m of input["while both previews are open"] as Array<Move>) {
    const where = m.in!.startsWith("preview A") ? a : m.in!.startsWith("preview B") ? b : original;
    if (where === a) sentToA.push(m);
    say(
      `${m.in!.slice(0, 9).padEnd(9)} ${m.id} ${m.input} ${flat(m.payload)} -> ${await where.how(m.input, m.payload, m.id)}`,
    );
  }
  const before = {
    original: texts(await original.read("active")),
    a: texts(await a.read("active")),
    b: texts(await b.read("active")),
    requestsFromPreview: checker.requests.length,
  };
  say(`before    original ${flat(before.original)}`);
  say(`before    preview A ${flat(before.a)}`);
  say(`before    preview B ${flat(before.b)}`);
  // Adopt A: the original's folder restarts under A's code. Nothing of the preview's folder is copied back.
  await original.stop();
  await a.stop();
  await b.stop();
  original = await run(dir, "A");
  const adoptedNoReplay = texts(await original.read("active"));
  say(`adopt A   original restarted under A's code: ${flat(adoptedNoReplay)}`);
  // The preview's messages are played again on the original, under their own ids.
  const replays: Array<string> = [];
  for (const m of sentToA) {
    replays.push(`${m.id} -> ${await original.how(m.input, m.payload, m.id)}`);
    replays.push(`${m.id} again -> ${await original.how(m.input, m.payload, m.id)}`);
  }
  for (const line of replays) say(`replay    ${line}`);
  // Beyond the input: the same replay if it had named note 1, which cy archived meanwhile.
  const archivedReplay = await original.how("pin", { id: 1 }, "a1-if-note-1");
  say(`replay    pin of archived note 1 -> ${archivedReplay}`);
  // Reject B: its folder is dropped. Restart everything and read.
  await original.stop();
  original = await run(dir, "A");
  const after = texts(await original.read("active"));
  const requestsAfter = checker.requests.length;
  say(`restart   notebook reads ${flat(after)}`);
  say(
    `checker   ${before.requestsFromPreview} request(s) from preview B, ${requestsAfter} in all after the restart`,
  );
  // Beyond the input: what adopting B by replay would cost. Done on a fork, so the notebook is untouched.
  await original.stop();
  const what = fork(dir);
  const asB = await run(what, "B");
  const replayB = texts([await asB.ask("save", { text: "pay rent" }, "b1")]);
  await asB.stop();
  say(
    `what if   B adopted by replay: b1 gives ${flat(replayB)}, checker now at ${checker.requests.length}`,
  );
  return {
    before,
    adoptedNoReplay,
    replays,
    archivedReplay,
    after,
    requestsAfter,
    replayB,
    requestsIfBAdopted: checker.requests.length,
  };
};
