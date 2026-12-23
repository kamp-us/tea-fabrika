// How much a host does to read one job's lines, with all it follows into the jobs behind its processes.
import { expect, it } from "@effect/vitest";
import { Program } from "@kalfa/program";
import { Effect } from "effect";

import { lend } from "./Bindings.ts";
import {
  flowIn,
  saveLine,
  spoil,
  type To,
  type World,
  world,
} from "./BorrowedLines.test-support.ts";
import { loopBeside, wrongLines } from "./BorrowedLines.ts";
import { root } from "./Pack.test-support.ts";
import { decisions } from "./RoomFlow.test-support.ts";
import { contractOf } from "./Script.ts";

const rolesOf = (count: number) => Array.from({ length: count }, (_, i) => "r" + i);
/** Says what any of its roles says, through a step of its own. */
const hears = (count: number) => `from ./tickets use relay
${rolesOf(count)
  .map((role) => "use @" + role)
  .join("\n")}
relay as r
${rolesOf(count)
  .map((role) => `@${role}: synced -> @r.pass`)
  .join("\n")}
@r: passed -> synced`;

interface Shape {
  /** How many roles each script has. */
  readonly wide: number;
  readonly levels: number;
  /** Every role of a script is a process of its own, and not one process for them all. */
  readonly apart: boolean;
}
const shapes: Readonly<Record<string, Shape>> = {
  "two roles on one process, twelve deep": { wide: 2, levels: 12, apart: false },
  "24 roles on one process, four deep": { wide: 24, levels: 4, apart: false },
  "one role, twelve deep": { wide: 1, levels: 12, apart: false },
  "three roles on jobs of their own, three deep": { wide: 3, levels: 3, apart: true },
  "24 different jobs": { wide: 24, levels: 1, apart: true },
};
/** Start the jobs of this shape one after the other, and answer what one more start on top of them is given at each level. */
const built = Effect.fnUntraced(function* (f: World, { wide, levels, apart }: Shape) {
  let nth = 0;
  const start = Effect.fnUntraced(function* (script: string, given: readonly To[]) {
    const lent = given.map((_, i) => `r${i}: @${names.get(given[i]!.id)}`).join(", ");
    const name = "job" + "abcdefghij"[Math.floor(nth / 10)] + (nth % 10);
    const line = `${script} with { ${lent} } as ${name}`;
    expect(yield* f.type(line, { board }), line).toMatchObject({ _tag: "accepted" });
    const said = (yield* decisions(f.ledger, ++nth)) as { result: object }[];
    // What the prompt takes, the room takes.
    expect(said.at(-1)!.result, line).toMatchObject({ _tag: "started" });
    const job = yield* f.last;
    names.set(job.id, name);
    yield* f.child(job.id, 0);
    return job;
  });
  const board = yield* f.serve("board", "provider");
  const names = new Map([[board.to.id as string, "board"]]);
  const all = Array.from({ length: wide }, (_, i) => i);
  const given: To[][] = [];
  const tree = (level: number): Effect.Effect<To, unknown, never> =>
    Effect.gen(function* () {
      if (level === 0) return yield* start("one", [board.to]);
      const under: To[] = [];
      for (const _ of all) under.push(yield* tree(level - 1));
      return yield* start("some", under);
    }) as never;
  if (apart) {
    const under: To[] = [];
    for (const _ of all) under.push(yield* tree(levels - 1));
    return [under];
  }
  let below = board.to;
  for (let level = 0; level <= levels; level++) {
    given.push(all.map(() => below));
    if (level < levels) below = yield* start("some", given.at(-1)!);
  }
  return given;
});
type Ask = (left: number) => Effect.Effect<{ readonly reads: number; readonly code?: string }>;
/** What the room and the prompt do for one more start on these processes, when the check of its file left this many steps. */
const looksOf = (f: World, given: readonly To[]) => {
  const program = f.programs.find((one) => Program.binding(one).name === root + "/some")!;
  const contract = contractOf(program)!;
  const { reading } = f.p.scripts;
  const ask =
    (room: boolean): Ask =>
    (left) =>
      f.ledger
        .transaction((tx) => {
          let reads = 0;
          const count = (...of: Parameters<typeof reading.executable>) => {
            reads++;
            return reading.executable(...of);
          };
          const host = {
            ...reading,
            contractOf,
            executable: Object.assign(count, { given: reading.executable.given }),
          };
          const paths = { ...contract.paths, rest: { ...contract.paths.rest, left } };
          const script = { ...contract, paths };
          const lent = given.map((to, i) => ({ ...to, role: "r" + i }));
          const borrowed = lent.map(({ role, ...to }) => lend(tx, role, to));
          const look = () =>
            (room
              ? wrongLines(tx, host, script, borrowed)
              : loopBeside(tx, host, script, lent, () => undefined)
            )?.code;
          const code = look();
          const once = reads;
          // An answer that was kept from the first look takes as much of the budget.
          expect(look()).toBe(code);
          return { reads: once, ...(code && { code }) };
        })
        .pipe(Effect.orDie);
  return { room: ask(true), prompt: ask(false) };
};
/** The fewest steps with which this look has an answer: how many it takes. */
const steps = Effect.fnUntraced(function* (ask: Ask) {
  let [low, high] = [0, 1_000_000];
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if ((yield* ask(middle)).code === "size") low = middle + 1;
    else high = middle;
  }
  return high;
});

// Plants: follow each role again, also to a process that was read; give each lent job a budget of its own; let the room take one process
// under two roles for two; or count no work for an answer that was kept.
for (const [name, shape] of Object.entries(shapes))
  it.effect(
    `W1 one look at a job's lines reads each process once, for ${name}: what it takes comes out of the one budget of a start, grows with the processes and not with the ways to them, and is the same each time`,
    () =>
      Effect.gen(function* () {
        const { wide, levels, apart } = shape;
        const roles = Object.fromEntries(
          ["provider", ...rolesOf(wide)].map((role) => [role, "provider"]),
        );
        const scripts = { some: hears(wide), one: hears(1) };
        const f = yield* world({ id: 1, word: 1, order: true }, scripts, [], roles);
        const given = yield* built(f, shape);
        yield* f.still;
        const under = apart
          ? Array.from({ length: levels }, (_, i) => wide ** (i + 1)).reduce((a, b) => a + b, 0)
          : levels;
        const looks = looksOf(f, given.at(-1)!);
        for (const [where, ask] of Object.entries(looks)) {
          const whole = yield* ask(1_000_000);
          expect(whole.code, where).toBe(undefined);
          expect(whole.reads, where).toBeLessThanOrEqual(2 * (under + 1));
          const most = yield* steps(ask);
          for (const left of [0, 1, 10, 100, 1000, Math.floor(most / 2), most - 1]) {
            const short = yield* ask(left);
            expect(short.code, where).toBe("size");
            // However deep it is, a read takes its part of this one budget.
            expect(short.reads, where + " " + left).toBeLessThanOrEqual(1 + left / 100);
          }
        }
        if (apart) return;
        const each: number[] = [];
        for (const one of given) each.push(yield* steps(looksOf(f, one).room));
        const more = each.slice(1).map((all, i) => all - each[i]!);
        // Each level adds as much as the one before it.
        expect(Math.max(...more.slice(1))).toBeLessThanOrEqual(2 * more[0]!);
      }).pipe(Effect.scoped),
    240_000,
  );

const last = 199;
/** Two hundred steps in a row, the first told by a role. */
const large = `from ./tickets use relay
use @provider
${Array.from({ length: last + 1 }, (_, i) => "relay as s" + i).join("\n")}
@provider: synced -> @s0.pass
${Array.from({ length: last }, (_, i) => `@s${i}: passed -> @s${i + 1}.pass`).join("\n")}
@s${last}: passed -> synced`;
// Plant: read the lines again with the programs they were loaded with.
it.effect(
  "W2 a script as large as its check allows starts with the project's own program, at the prompt and in the room",
  () =>
    Effect.gen(function* () {
      const f = yield* world({ id: 1, word: 1, order: true }, { large }, [], {
        provider: "provider",
      });
      const board = yield* f.serve("board", "provider");
      expect(yield* f.type("large with { provider: @board } as big", { board })).toMatchObject({
        _tag: "accepted",
      });
      const said = (yield* decisions(f.ledger, 1)) as { result: object }[];
      expect(said.at(-1)!.result).toMatchObject({ _tag: "started" });
    }).pipe(Effect.scoped),
  240_000,
);

/** Eighty steps in a row, and a process whose words go nowhere else. */
const long = `from ./tickets use relay
use @provider
${Array.from({ length: 80 }, (_, i) => "relay as s" + i).join("\n")}
@provider: synced -> @s0.pass
${Array.from({ length: 79 }, (_, i) => `@s${i}: passed -> @s${i + 1}.pass`).join("\n")}
@s79: passed -> heard`;
const holds =
  "from ./tickets use own_provider\nown_provider as p" +
  ["synced", "failed", "answer", "closed"].map((word) => `\n@p: ${word} -> said`).join("");
const pass = `from ./tickets use sync_log
use @x
use @y
sync_log as log
@x: synced -> @y.synced`;
const inputs = ["synced", "failed", "answer", "apply", "quit", "crash"];
// Plant: give the check of the typed lines in a room a budget of its own.
for (const [count, bad, code] of [
  [100, false, undefined],
  [12, true, "unread"],
  [100, true, "size"],
] as const)
  it.effect(
    `W1 the typed lines beside a start or a line are read out of its one budget, and too many of them are too large at the prompt, in the room and for a job: ${count} lines from a script of eighty steps, ${bad ? "beside one that is a loop by itself" : "all good"}`,
    () =>
      Effect.gen(function* () {
        const roles = { provider: "provider", x: "provider", y: "provider" };
        const f = yield* world({ id: 1, word: 1, order: true }, { long, holds, pass }, [], roles);
        const board = yield* f.serve("board", "provider");
        const ends: { readonly actor: string; readonly id: To["id"] }[] = [];
        // Two more than the lines need: one for each thing that is asked below.
        for (let i = 0; i < 2 + Math.ceil(count / inputs.length); i++) {
          const actor = "q" + "abcdefghijklmnopqrstuvwxyz"[i];
          ends.push({ actor, id: (yield* f.start("own_provider as " + actor, {})).id });
        }
        const big = yield* f.start("long with { provider: @board } as big", { board });
        yield* f.child(big.id, 79);
        yield* f.still;
        expect(yield* f.type("@big: heard -> @qa.synced", {})).toMatchObject({ _tag: "accepted" });
        yield* f.still;
        const typed = `@big: heard -> @${ends.at(-1)!.actor}.synced`;
        const start = `pass with { x: @${ends.at(-2)!.actor}, y: @board } as x`;
        const old = yield* f.prompt({ board }, f.unchecked);
        // Both are taken now, and the room answers them once the other lines are there.
        yield* f.sleep;
        expect(yield* f.type(typed, {})).toMatchObject({ _tag: "accepted" });
        const flow = yield* flowIn(f, big);
        for (let i = 1; i < count; i++)
          yield* saveLine(f, flow, "line" + i, (edge) => ({
            ...edge,
            to: {
              ...edge.to,
              ...ends[Math.floor(i / inputs.length)]!,
              input: inputs[i % inputs.length]!,
            },
          }));
        if (bad) yield* spoil(f, flow);
        const refused = { _tag: "refused", fault: { code } };
        const answer = code ? refused : { _tag: "accepted" };
        expect(yield* f.type(typed, {})).toMatchObject(answer);
        expect(yield* f.type(start, { board })).toMatchObject(answer);
        if (code) expect(yield* old.line(start)).toMatchObject({ _tag: "accepted" });
        yield* f.revive;
        yield* f.still;
        const last = (yield* f.wires()).at(-1)!;
        expect(last).toMatchObject(code ? { _tag: "refused", reason: code } : { _tag: "present" });
        const job = yield* f.job(ends.length + 2);
        if (!code) return expect((yield* f.child(job.id, 0)).id).toBeTruthy();
        yield* f.ended(job);
        expect(yield* f.reasons(job)).toContain("BindingRefused");
      }).pipe(Effect.scoped),
    240_000,
  );
