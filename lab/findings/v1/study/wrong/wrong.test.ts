/**
 * How each API treats a wrong program, matched. One bug at a time is planted by text in reservations on candidate 2
 * and on the rival. Each is reached through the study's one door, as a caller would.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterAll, expect, it } from "vitest";

import { door as c2Door } from "../door/c2.ts";
import { door as rivalDoor } from "../door/rival.ts";
import type { App, Open, Reply } from "../port.ts";

const here = import.meta.dirname;
const made = join(here, ".made");
const c2 = readFileSync(join(here, "../reservations/c2/program.ts"), "utf8");
const rival = readFileSync(join(here, "../reservations/rival/reservations.ts"), "utf8");

const C2_CLAIM = "claim: Effect.fnUntraced(function* ({ room, hour, who }) {";
const C2_HOLDER = "holder: ({ room, hour }) =>";
const RIVAL_CLAIM =
  "run: ({ holds }, { room, hour, who }) => {\n        if (!isOpen(hour)) return Machine.fail(new Closed({ hour }));";
const RIVAL_HOLDER = "({ holds }, { room, hour }: typeof Slot.Type) =>";
const thrown = '(() => { throw new Error("a bug"); })()';

type Bug = readonly [
  name: string,
  c2From: string,
  c2Add: string,
  rivalFrom: string,
  rivalAdd: string,
  how: "send" | "read",
];
const bugs: ReadonlyArray<Bug> = [
  [
    "the input throws",
    C2_CLAIM,
    `\nif (room === "boom") throw new Error("a bug");`,
    RIVAL_CLAIM,
    `\nif (room === "boom") throw new Error("a bug");`,
    "send",
  ],
  [
    "the input's answer does not fit",
    C2_CLAIM,
    `\nif (room === "boom") return { room, hour: "nine", who } as never;`,
    RIVAL_CLAIM,
    `\nif (room === "boom") return { answer: { room, hour: "nine", who } as never };`,
    "send",
  ],
  [
    "the question throws",
    C2_HOLDER,
    ` room === "boom" ? ${thrown} :`,
    RIVAL_HOLDER,
    ` room === "boom" ? ${thrown} :`,
    "read",
  ],
  [
    "the input fails with a failure it never declared",
    C2_CLAIM,
    `\nif (room === "boom") return yield* Effect.fail({ _tag: "Surprise" } as never);`,
    RIVAL_CLAIM,
    `\nif (room === "boom") return Machine.fail({ _tag: "Surprise" } as never);`,
    "send",
  ],
  [
    "the input announces a value that does not fit",
    C2_CLAIM,
    `\nif (room === "boom") { yield* Reservations.emit("claimed", { room, hour: "nine", who } as never); return { room, hour, who }; }`,
    RIVAL_CLAIM,
    `\nif (room === "boom") return { answer: { room, hour, who }, events: [["claimed", { room, hour: "nine", who } as never]] };`,
    "send",
  ],
  [
    "the input saves a value that does not fit",
    C2_CLAIM,
    `\nif (room === "boom") { yield* State.set(holds, [{ room, hour: "nine", who }] as never); return { room, hour, who }; }`,
    RIVAL_CLAIM,
    `\nif (room === "boom") return { model: { holds: [{ room, hour: "nine", who }] as never }, answer: { room, hour, who } };`,
    "send",
  ],
  [
    "the question's answer does not fit",
    C2_HOLDER,
    ` room === "boom" ? Effect.succeed(7 as never) :`,
    RIVAL_HOLDER,
    ` room === "boom" ? (7 as never) :`,
    "read",
  ],
];

rmSync(made, { recursive: true, force: true });
mkdirSync(made, { recursive: true });
const dirs: Array<string> = [];
afterAll(() => {
  rmSync(made, { recursive: true, force: true });
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const word = (reply: Reply) => ("ok" in reply ? "ok" : `failed: ${reply.failed.tag}`);
const within = <A>(work: Promise<A>, otherwise: A) =>
  Promise.race([work, new Promise<A>((done) => setTimeout(() => done(otherwise), 8_000))]);
const hung: Reply = { failed: { tag: "NO ANSWER IN 8 S" } };

/** What a caller sees: the reply to the bugged call, then the next caller's input and question, then both after a reopen. */
const story = async (open: Open, how: "send" | "read") => {
  const dir = mkdtempSync(join(tmpdir(), "wrong-"));
  dirs.push(dir);
  const app: App = await open(dir);
  const first = await within(app.send("m1", "claim", { room: "a", hour: 9, who: "ann" }), hung);
  const bugged =
    how === "send"
      ? await within(app.send("m2", "claim", { room: "boom", hour: 9, who: "ann" }), hung)
      : await within(app.read("holder", { room: "boom", hour: 9 }), hung);
  const next = await within(app.send("m3", "claim", { room: "b", hour: 9, who: "bob" }), hung);
  const asked = await within(app.read("holder", { room: "a", hour: 9 }), hung);
  await app.reopen();
  const later = await within(app.send("m4", "claim", { room: "c", hour: 9, who: "cat" }), hung);
  const askedLater = await within(app.read("holder", { room: "b", hour: 9 }), hung);
  const again =
    how === "send"
      ? await within(app.send("m2", "claim", { room: "boom", hour: 9, who: "ann" }), hung)
      : null;
  const events = await within(
    app.events().then((all) => all.length),
    -1,
  );
  await within(app.close(), undefined);
  return {
    "a good claim first": word(first),
    "the bugged call":
      how === "read" && "ok" in bugged ? `ok: ${JSON.stringify(bugged.ok)}` : word(bugged),
    "the next caller's claim": word(next),
    "the next caller's question": "ok" in asked ? `ok: ${JSON.stringify(asked.ok)}` : word(asked),
    "a claim after a reopen": word(later),
    "a question after a reopen":
      "ok" in askedLater ? `ok: ${JSON.stringify(askedLater.ok)}` : word(askedLater),
    "the bugged id sent again after the reopen": again === null ? "not sent" : word(again),
    "announcements at the end": events,
  };
};

const seen: Record<string, Record<string, unknown>> = {};
const once = (source: string, from: string) =>
  expect(source.split(from).length, "the text is there once").toBe(2);

it("control: with no bug both APIs tell the same story", async () => {
  writeFileSync(join(made, "c2-control.ts"), c2);
  writeFileSync(join(made, "rival-control.ts"), rival);
  const a = await import(/* @vite-ignore */ join(made, "c2-control.ts"));
  const b = await import(/* @vite-ignore */ join(made, "rival-control.ts"));
  const told = {
    "candidate 2": await story(c2Door(a.Reservations, a.ReservationsLive), "send"),
    "the rival": await story(rivalDoor(b.reservations), "send"),
  };
  seen["no bug (the `boom` room is a plain room)"] = told;
  expect(told["candidate 2"]).toEqual(told["the rival"]);
  expect(told["candidate 2"]["the bugged call"]).toBe("ok");
  expect(told["candidate 2"]["announcements at the end"]).toBe(4);
}, 120_000);

for (const [n, [name, c2From, c2Add, rivalFrom, rivalAdd, how]] of bugs.entries())
  it(`bug ${n + 1}: ${name}`, async () => {
    once(c2, c2From);
    once(rival, rivalFrom);
    writeFileSync(
      join(made, `c2-${n}.ts`),
      c2.replace(c2From, () => c2From + c2Add),
    );
    writeFileSync(
      join(made, `rival-${n}.ts`),
      rival.replace(rivalFrom, () => rivalFrom + rivalAdd),
    );
    const a = await import(/* @vite-ignore */ join(made, `c2-${n}.ts`));
    const b = await import(/* @vite-ignore */ join(made, `rival-${n}.ts`));
    seen[name] = {
      "candidate 2": await story(c2Door(a.Reservations, a.ReservationsLive), how),
      "the rival": await story(rivalDoor(b.reservations), how),
    };
  }, 120_000);

/** The mend: the rival's guard also covers what it saves and announces. 6 lines for 1, in a copy of its layer. */
const KEEP = '                yield* keep(before, next, { name: tag, kind: "input", payload });';
const MENDED = `                const kept = yield* Effect.exit(keep(before, next, { name: tag, kind: "input", payload }));
                if (kept._tag === "Failure")
                  return yield* new Unanswerable({
                    input: tag,
                    problem: \`could not be kept: \${String(Cause.squash(kept.cause)).split("\\n")[0]!.slice(0, 120)}\`,
                  });`;

for (const n of [4, 5])
  it(`the mend: on a mended copy of the rival's layer, bug ${n + 1} costs one refusal`, async () => {
    const layer = readFileSync(join(here, "../../rival/Machine.ts"), "utf8");
    once(layer, KEEP);
    writeFileSync(
      join(made, "Machine.ts"),
      layer
        .replace(KEEP, () => MENDED)
        .replaceAll('"../../../candidates/', '"../../../../../candidates/'),
    );
    const [name, , , rivalFrom, rivalAdd] = bugs[n]!;
    writeFileSync(
      join(made, `rival-mended-${n}.ts`),
      rival
        .replace(rivalFrom, () => rivalFrom + rivalAdd)
        .replaceAll('"../../../rival/Machine.ts"', '"./Machine.ts"'),
    );
    const b = await import(/* @vite-ignore */ join(made, `rival-mended-${n}.ts`));
    const told = await story(rivalDoor(b.reservations), "send");
    seen[name]!["the rival, mended"] = told;
    expect(told["the bugged call"]).toBe("failed: Unanswerable");
    expect(told["the next caller's claim"]).toBe("ok");
    expect(told["a claim after a reopen"]).toBe("ok");
    expect(told["a question after a reopen"]).toBe('ok: "bob"');
    expect(told["announcements at the end"]).toBe(3);
  }, 120_000);

for (const n of [0, 1, 2, 3, 6])
  it(`the mend changes nothing for bug ${n + 1}`, async () => {
    const layer = readFileSync(join(here, "../../rival/Machine.ts"), "utf8");
    writeFileSync(
      join(made, "Machine.ts"),
      layer
        .replace(KEEP, () => MENDED)
        .replaceAll('"../../../candidates/', '"../../../../../candidates/'),
    );
    const [name, , , rivalFrom, rivalAdd, how] = bugs[n]!;
    writeFileSync(
      join(made, `rival-mended-${n}.ts`),
      rival
        .replace(rivalFrom, () => rivalFrom + rivalAdd)
        .replaceAll('"../../../rival/Machine.ts"', '"./Machine.ts"'),
    );
    const b = await import(/* @vite-ignore */ join(made, `rival-mended-${n}.ts`));
    const told = await story(rivalDoor(b.reservations), how);
    expect(told).toEqual(seen[name]!["the rival"]);
    seen[name]!["the rival, mended"] = told;
  }, 120_000);

it("writes what was seen", () => {
  // `WRONG_OUT` names another file, for a run on a kernel copy.
  writeFileSync(
    process.env.WRONG_OUT ?? join(here, "seen.json"),
    `${JSON.stringify(seen, null, 2)}\n`,
  );
  expect(Object.keys(seen)).toHaveLength(bugs.length + 1);
});
