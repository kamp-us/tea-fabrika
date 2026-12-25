/** Test code only: a chat in the usual world of the Mac laws, with containers in memory and a scripted peer for the adapter. */
import { expect } from "@effect/vitest";
import { Effect } from "effect";
import { ChildProcess } from "effect/process";

import { ADAPTER, OPENING, REVIEW, right, textOf, WORK } from "./Chat.test-support.ts";
import { scripted } from "./Claude.test-support.ts";
import { fixture, type Install } from "./Mac.test-support.ts";
import * as Mac from "./mac.ts";
import { look, minute } from "./MacApart.test-support.ts";
import type { options } from "./Peer.test-support.ts";
import { reach } from "./ProgramTurn.test-support.ts";

type Draw = Parameters<typeof fixture>[0];
/** The usual world with a chat as its one harness. The image is the reviewed one, unless a law says else. */
export const chat = Effect.fnUntraced(function* (
  draw: Draw,
  {
    make = Mac.make,
    selected = REVIEW,
    servers = [],
    script = false,
  }: {
    /** The one row is a harness of the project's own from the first process on. */
    readonly script?: boolean;
    readonly make?: Install;
    readonly selected?: string;
    readonly servers?: ReturnType<typeof options>["servers"];
  } = {},
) {
  /** `row` is the name of the one row in the settings of the next process, and `script` what it runs: Claude where false. */
  const settings = { image: selected, row: "first", script };
  const install: Install = (book, host, sessions) =>
    make(
      book,
      { ...host, transport: () => Effect.succeed(servers) },
      {
        ...sessions,
        spec: { image: settings.image },
        harnesses: {
          [settings.row]: settings.script ? sessions.harnesses["first"]! : { chat: true },
        },
      },
    );
  const f = yield* fixture(draw, undefined, 2, "window", undefined, install);
  f.box.rebuild(selected);
  /** What each container was asked to start, in order. */
  const started: { readonly name: string; readonly command: ChildProcess.Command }[] = [];
  const spawners = f.jobs.map((job) => ({ job, ...scripted(undefined, () => job.p.row) }));
  f.box.inside.spawn = (name) => (command) => {
    started.push({ name, command });
    return spawners.find(({ job }) => job.home.name === name)!.spawner.spawn(command);
  };
  const answer = { text: textOf(right()), limits: [] as { bytes: number; time: unknown }[] };
  f.box.inside.look = (limit) =>
    Effect.sync(() => {
      answer.limits.push(limit);
      return answer.text;
    });
  const outcomes = (reference: string) =>
    f.replies.filter((r) => r.reference === reference).map((r) => r.outcome);
  /** A prompt as the project makes one. `issue` and `deliver` of the usual world send a text as it is. */
  const send = (work?: typeof f.work, text = f.prompt.text) => f.send(work, OPENING + text);
  return { ...f, send, settings, started, answer, outcomes };
});
export type World = Effect.Success<ReturnType<typeof chat>>;

/** Exactly what starts Claude Code, of everything that a start can say. */
export const line = ChildProcess.make(ADAPTER, [], {
  cwd: WORK,
  stdin: { stream: "pipe", endOnDone: false },
  stdout: "pipe",
  stderr: "ignore",
});
/** One turn that is refused with this line. Nothing starts, and the person hears it once however long it goes on. */
export const refused = Effect.fnUntraced(function* (f: World, words: string) {
  const [before, opened, told] = [f.started.length, f.box.count("open"), f.refusals.length];
  const reference = yield* f.send();
  yield* reach("a refusal", () => f.refusals.length > told);
  const opens = f.box.count("open") - opened;
  yield* look;
  yield* look;
  expect(f.box.count("open") - opened, "no second open within the minute").toBe(opens);
  yield* minute;
  yield* minute;
  expect(f.refusals.slice(told)).toEqual([words]);
  expect(f.outcomes(reference)).toEqual([]);
  expect(f.started).toHaveLength(before);
  expect(f.box.running(f.job.home.name)).toBe(false);
  return { reference, opens };
});
export const answered = Effect.fnUntraced(function* (f: World, reference: string) {
  yield* reach("the answer of the turn", () => f.outcomes(reference).length > 0);
  expect(f.outcomes(reference)).toEqual(["ended"]);
});
