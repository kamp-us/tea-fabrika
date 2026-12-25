/** The contract moves of `../w-replace/contract.test.ts` and the attack's M1 and M2, with and without the guards. */
import { writeFileSync } from "node:fs";

import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import * as Undo from "../candidate2/UndoContract.ts";
import { folder, rows, tryStart } from "../w-replace/kit.ts";
import { Item, type Moves, pad } from "../w-replace/pad.ts";
import { check, declared, fingerprint, misfits, misfitsOf, mergeOnce, moved } from "./guard.ts";

const At = Schema.Struct({ id: Schema.Int, at: Schema.Int });
const moves: Record<string, readonly [Moves, Moves]> = {
  "control: nothing moves": [{}, {}],
  "(a) input gets an optional field": [
    {},
    { payload: { text: Schema.String, tag: Schema.optionalKey(Schema.String) } },
  ],
  "(a2) input gets a required field": [
    {},
    { payload: { text: Schema.String, tag: Schema.String } },
  ],
  "(b) answer gets a required field": [{}, { success: At, answer: (id) => ({ id, at: 7 }) }],
  "(c) a failure is added": [{}, { limit: 2 }],
  "(c2) a failure is removed, one on record": [{ limit: 1 }, {}],
  "(d) answer gets a fourth word": [
    {},
    { words: Schema.Literals(["undone", "changed", "blocked", "gone"]), word: "gone" },
  ],
  "(e) an input is removed, answers on record": [{}, { undo: false }],
  "(f) a read is removed": [{}, { count: "none" }],
  "(g) a read is added": [{}, { last: true }],
  "M2 an answer changes its type": [{}, { success: Schema.String, answer: (id) => `${id}` }],
  "downgrade of (b): old code, newer record": [
    { success: At, answer: (id) => ({ id, at: 7 }) },
    {},
  ],
  "downgrade of (d): old code, newer record": [
    { words: Schema.Literals(["undone", "changed", "blocked", "gone"]), word: "gone" },
    {},
  ],
};
const short = (text: string) => text.replace(/\s+/g, " ").slice(0, 150);

/** Writes a record under `before`, then asks each guard what it says of `after`, then replays m1..m3 with no guard. */
const run = async ([before, after]: readonly [Moves, Moves]) => {
  const dir = folder();
  const [was, wasLayer] = pad(before);
  const old = await tryStart(dir, was, wasLayer);
  if (typeof old === "string") throw new Error(old);
  await old.how("add", { text: "a" }, "m1");
  await old.how("add", { text: "b" }, "m2");
  if (before.undo !== false) await old.how("undo", {}, "m3");
  await old.kill();
  const [now, nowLayer] = pad(after);
  const contract = (now as any).program;
  const guardA = check(dir, contract);
  const guardB = moved(
    fingerprint((was as any).declaration.inputs),
    fingerprint((now as any).declaration.inputs),
  );
  const p = await tryStart(dir, now, nowLayer);
  if (typeof p === "string") return { "(a) at open": guardA, "today's open": short(p) };
  const again: Array<string> = [];
  const withC: Array<string> = [];
  for (const [tag, data, id] of [
    ["add", { text: "a" }, "m1"],
    ["add", { text: "b" }, "m2"],
    ["undo", {}, "m3"],
  ] as const) {
    const exit: any = await p
      .exit(tag, data, id)
      .catch((error: unknown) => ({ thrown: String(error) }));
    const kind = (e: any) =>
      e.thrown !== undefined
        ? "THROWN"
        : e._tag === "Success"
          ? "answer"
          : e.cause.reasons.some((r: any) => r._tag === "Die")
            ? "DEFECT"
            : `failure ${e.cause.reasons[0]?.error?._tag}`;
    again.push(`${id} ${kind(exit)}`);
    withC.push(`${id} ${exit.thrown === undefined ? kind(declared(tag, exit)) : "THROWN"}`);
  }
  await p.kill();
  return {
    "(a) at open": guardA,
    "(a) with the word drop": check(dir, contract, ["add", "undo"]),
    "(b) fingerprints that moved": guardB.join(", ") || "none",
    "no guard: replay": again.join(", "),
    "(c) replay": withC.join(", "),
  };
};

describe("the contract moves, with no guard and with each guard", () => {
  for (const [name, pair] of Object.entries(moves))
    it(name, async () => {
      expect(await run(pair)).toMatchSnapshot();
    });
});

describe("guard (a) on a large record", () => {
  it("10,000 answers: the decode, and the read of a real record of 300", async () => {
    const dir = folder();
    const [was, layer] = pad({});
    const p = await tryStart(dir, was, layer);
    if (typeof p === "string") throw new Error(p);
    for (let i = 0; i < 300; i++) await p.how("add", { text: `t${i}` }, `m${i}`);
    await p.kill();
    const contract = (was as any).program;
    let at = performance.now();
    expect(misfits(dir, contract)).toEqual([]);
    const real300 = performance.now() - at;
    const inbox = rows(dir, "inbox/p").filter(({ type }) => type === "input");
    const steps = rows(dir, "steps/p");
    const many = { inbox: [] as Array<any>, steps: [] as Array<any> };
    for (let i = 0; i < 10_000; i++) {
      many.inbox.push({ ...inbox[i % 300]!, id: `in:x${i}` });
      many.steps.push({ type: "step", body: { cursor: i + 1, reply: { id: i + 1 } } });
    }
    void steps;
    at = performance.now();
    expect(misfitsOf(contract, many.inbox, many.steps)).toEqual([]);
    const decode10k = performance.now() - at;
    at = performance.now();
    fingerprint((was as any).declaration.inputs);
    const print = performance.now() - at;
    writeFileSync(
      new URL("./cost.txt", import.meta.url),
      `COST real record of 300 (read and decode): ${real300.toFixed(1)} ms; decode of 10,000 in memory: ${decode10k.toFixed(1)} ms; fingerprint: ${print.toFixed(2)} ms\n`,
    );
    expect(decode10k).toBeLessThan(5000);
  }, 120_000);
});

describe("names", () => {
  const other = Undo.inputs;
  it("control (M1): upstream's merge takes two `undo` in silence", () => {
    expect([...Undo.inputs.merge(other).requests.keys()]).toEqual(["undo", "redo"]);
  });
  it("mergeOnce refuses a name given twice, by name", () => {
    expect(() => mergeOnce(Undo.inputs, other)).toThrow("two inputs are named undo");
  });
  it("two Undo contracts on one page: upstream's prefix, and what the caller writes", () => {
    const left = Undo.inputs.prefix("left.");
    const right = Undo.inputs.prefix("right.");
    const both = mergeOnce(left, right);
    expect([...both.requests.keys()]).toEqual([
      "left.undo",
      "left.redo",
      "right.undo",
      "right.redo",
    ]);
    const rpc: any = both.requests.get("right.undo");
    expect(Schema.decodeUnknownSync(rpc.payloadSchema)({ edit: "e1" })).toEqual({ edit: "e1" });
    // The same prefix twice is still caught.
    expect(() => mergeOnce(left, Undo.inputs.prefix("left."))).toThrow("left.undo");
    void Item;
  });
});
