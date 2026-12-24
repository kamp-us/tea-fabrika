/** Real processes, a real file and a real kill signal. */
import * as Fs from "node:fs";

import { Effect } from "effect";
import { expect, it } from "vitest";

import { Process } from "../../../contenders/service/kernel/index.ts";
import { notes, NotesLive } from "../../../contenders/service/programs/notes.ts";
import { onFile, temp } from "../kit.ts";
import { inputs, oks, worker } from "./spawn.ts";

it("CONFIRMED T2: SIGKILL at a random moment, 20 lives of one process: no answered save is lost, none is doubled", { timeout: 60_000 }, async () => {
  const folder = temp();
  const acked = new Map<string, string>();
  for (let n = 0; n < 20; n++) {
    const one = worker("save", folder, `life${n}`, 100_000);
    await one.ready;
    one.go();
    while (oks(one).length === 0) await new Promise((next) => setTimeout(next, 1));
    await new Promise((next) => setTimeout(next, (n * 37) % 60));
    one.child.kill("SIGKILL");
    await one.ended;
    for (const line of one.lines) {
      const [ok, text, id] = line.split(" ");
      if (ok === "ok") acked.set(text!, id!);
    }
  }
  const found = await Effect.runPromise(
    onFile(folder, Effect.gen(function* () {
      const process = yield* Process.make(NotesLive, "n");
      yield* process.call("find", { text: "no such note" });
      return yield* process.read(notes);
    })),
  );
  const byText = new Map(found.map((note) => [note.text, String(note.id)]));
  expect(acked.size).toBeGreaterThan(30);
  expect([...acked].filter(([text, id]) => byText.get(text) !== id)).toEqual([]);
  expect(new Set(found.map((note) => note.id)).size).toBe(found.length);
  expect(byText.size).toBe(found.length);
  Fs.rmSync(folder, { recursive: true });
});

it("BREAKS T2 and T4: two OS processes that post to one log lose messages that were answered as durable", { timeout: 60_000 }, async () => {
  let lost = 0;
  let sent = 0;
  for (let round = 0; round < 6 && lost === 0; round++) {
    const folder = temp();
    const both = [worker("post", folder, "a", 1500), worker("post", folder, "b", 1500)];
    await Promise.all(both.map((each) => each.ready));
    for (const each of both) each.go();
    await Promise.all(both.map((each) => each.ended));
    const kept = inputs(folder);
    const acked = both.flatMap(oks);
    sent += acked.length;
    lost += acked.filter((id) => !kept.has(id)).length;
    Fs.rmSync(folder, { recursive: true });
  }
  console.log(`posted from two processes: ${sent} answered, ${lost} lost`);
  expect(lost).toBeGreaterThan(0);
});

it("BREAKS delivery: a running process never takes a message that another OS process posted to it", { timeout: 30_000 }, async () => {
  const folder = temp();
  const listener = worker("listen", folder, "l", 2500);
  await listener.ready;
  listener.go();
  while (!listener.lines.includes("open")) await new Promise((next) => setTimeout(next, 10));
  const poster = worker("post", folder, "p", 1);
  await poster.ready;
  poster.go();
  await poster.ended;
  await listener.ended;
  expect(oks(poster)).toEqual(["p-0"]); // durable
  expect(listener.lines).toEqual(["open"]); // and not run for as long as the listener lived
  Fs.rmSync(folder, { recursive: true });
});

it("BREAKS T4: two OS processes that run one Notes on one file: answered saves are lost, or a copy hangs", { timeout: 60_000 }, async () => {
  const folder = temp();
  const both = [worker("save", folder, "a", 50), worker("save", folder, "b", 50)];
  await Promise.all(both.map((each) => each.ready));
  for (const each of both) each.go();
  await Promise.race([Promise.all(both.map((each) => each.ended)), new Promise((next) => setTimeout(next, 5000))]);
  const hung = both.filter((each) => each.child.exitCode === null).length;
  for (const each of both) each.child.kill("SIGKILL");
  await Promise.all(both.map((each) => each.ended));
  const reopened = await Effect.runPromiseExit(
    onFile(folder, Effect.gen(function* () {
      const process = yield* Process.make(NotesLive, "n");
      yield* process.call("find", { text: "no such note" });
      return yield* process.read(notes);
    })),
  );
  const acked = both.flatMap((each) => each.lines.filter((line) => line.startsWith("ok ")).map((line) => line.slice(3)));
  const found = reopened._tag === "Success" ? new Set(reopened.value.map((note) => `${note.text} ${note.id}`)) : undefined;
  const lost = found === undefined ? "the log no longer opens" : acked.filter((each) => !found.has(each)).length;
  console.log(`two copies on one file: ${acked.length} of 100 answered, copies that hung: ${hung}, answered and lost or renumbered: ${lost}`);
  expect(hung > 0 || lost !== 0).toBe(true);
  Fs.rmSync(folder, { recursive: true });
});
