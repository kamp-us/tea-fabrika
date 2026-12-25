/**
 * The control: a plain copy and a diff. Plays `../input.json` on a notebook folder and two `cp -r` copies, then
 * tries three ways to adopt proposal A. Every line it logs is a move or a count.
 */
import { execSync } from "node:child_process";
import { cpSync, readdirSync, readFileSync, rmSync } from "node:fs";

import { Notes, notesLayer } from "../../../../candidate2/pages.ts";
import { flat, folder, open } from "../../../../test/kit.ts";
import { NotesA, notesLayerA } from "./proposalA.ts";
import { NotesB, notesLayerB, recorder } from "./proposalB.ts";

type Move = { in?: string; id: string; input: string; payload: unknown };
const input = JSON.parse(readFileSync(new URL("../input.json", import.meta.url), "utf8")) as {
  start: Array<Move>;
  "while both previews are open": Array<Move>;
};
const brief = (notes: ReadonlyArray<any>) =>
  notes.map((n) => `${n.id}:${n.text}${n.pinned ? " (pinned)" : ""}`);
const sh = (command: string) => {
  try {
    return execSync(command, { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
  } catch (error) {
    return String((error as { stdout?: string }).stdout ?? error);
  }
};

export const play = async ({ collide = false, archived = false } = {}) => {
  const log: Array<string> = [];
  const say = (line: string) => void log.push(line);
  recorder.requests.length = 0;
  let hand = 0;
  const step = (what: string) => say(`  by hand ${++hand}: ${what}`);

  // The working notebook.
  const dir = folder();
  let original = await open(dir, Notes, notesLayer());
  for (const m of input.start) {
    await original.ask(m.input, m.payload, m.id);
    say(`original ${m.id} ${m.input} ${flat(m.payload)}`);
  }

  // Two copies, taken while the original runs.
  const dirA = `${dir}-A`;
  const dirB = `${dir}-B`;
  cpSync(dir, dirA, { recursive: true });
  step("cp -r notebook notebook-A");
  cpSync(dir, dirB, { recursive: true });
  step("cp -r notebook notebook-B");
  let a = await open(dirA, NotesA, notesLayerA());
  step("start proposal A's code on notebook-A");
  let b = await open(dirB, NotesB, notesLayerB());
  step("start proposal B's code on notebook-B");
  if (collide) {
    const made = await a.ask("save", { text: "fix the bike" }, "a0");
    say(`copy A a0 save "fix the bike" -> note ${made.id} (the extra move of the collision case)`);
  }
  const pinId = collide ? 3 : undefined;
  for (const m of input["while both previews are open"]) {
    const where = m.in === "preview A" ? a : m.in === "preview B" ? b : original;
    const payload =
      m.id === "a1" && pinId !== undefined
        ? { id: pinId }
        : m.id === "m4" && archived
          ? { id: 2 }
          : m.payload;
    say(
      `${m.in} ${m.id} ${m.input} ${flat(payload)} -> ${await where.how(m.input, payload, m.id)}`,
    );
  }
  const afterPreviewB = recorder.requests.length;
  say(`recorder after preview B: ${afterPreviewB} request(s)`);
  const pinnedInA = brief(await a.read("active"));
  say(`copy A reads ${flat(pinnedInA)}`);
  await a.kill();
  await b.kill();
  await original.kill();
  const before = hand;

  // Option (c): diff the folders and merge the saved records.
  const files = readdirSync(dir);
  const diff = sh(`diff -r ${dir} ${dirA} | sed 's#${dir}#notebook#g' | head -5`).trim();
  say(`option (c): files in the record: ${flat(files)}`);
  say(`option (c): diff -r notebook notebook-A says: ${diff}`);

  // Option (a): throw the original away and keep copy A.
  const dirKeepA = `${dir}-keepA`;
  cpSync(dirA, dirKeepA, { recursive: true });
  const kept = await open(dirKeepA, NotesA, notesLayerA());
  const optionA = brief(await kept.read("active"));
  await kept.kill();
  say(
    `option (a): keep copy A, drop the original (3 by hand: stop, mv, start) -> ${flat(optionA)}`,
  );

  // Option (b): keep the original, put A's code on it, do the pin again by hand.
  hand = before;
  step("stop the original");
  let adopted = await open(dir, NotesA, notesLayerA());
  step("start proposal A's code on the original's folder");
  const redo = await adopted.how("pin", { id: pinId ?? 2 }, "a1");
  step(`send pin ${flat({ id: pinId ?? 2 })} again, by hand, under the id a1: ${redo}`);
  rmSync(dirA, { recursive: true, force: true });
  step("rm -r notebook-A");
  rmSync(dirB, { recursive: true, force: true });
  step("rm -r notebook-B (the rejected proposal)");
  await adopted.kill();
  const afterAdopt = recorder.requests.length;
  adopted = await open(dir, NotesA, notesLayerA());
  step("restart");
  const optionB = brief(await adopted.read("active"));
  const all = optionB;
  await adopted.kill();
  say(`option (b): after the restart the notebook reads ${flat(optionB)}`);
  say(`recorder after adoption and restart: ${recorder.requests.length} request(s)`);
  const leftOfB = readdirSync(`${dir}/..`).filter((name) => `${dir}-B`.endsWith(name)).length;
  rmSync(dirKeepA, { recursive: true, force: true });
  return {
    log,
    pinnedInA,
    optionA,
    optionB: all,
    diff,
    files,
    recorder: { afterPreviewB, afterAdopt, end: recorder.requests.length },
    leftOfB,
    byHand: hand,
    redo,
  };
};
