/**
 * Experiment 3. The contract moves. For each move: a record written under the OLD contract is opened with the new one,
 * and a caller built against the OLD contract sends its old lines again (the same message ids) and then new ones.
 */
import { Effect, Schema } from "effect";
import { describe, expect, it } from "vitest";

import { flat, folder, rows, short, tryStart } from "./kit.ts";
import { Item, type Moves, pad, Words } from "./pad.ts";

const end = (how: string) => {
  const exit = JSON.parse(how);
  return exit._tag === "Success" ? flat(exit.value) : `FAILED ${short(exit.cause)}`;
};
const steps = (dir: string) => rows(dir, "steps/p").filter(({ type }) => type !== "opened").length;
/** What the old caller's schema makes of a new answer. */
const fits = (schema: Schema.Top, answer: string) => {
  if (answer.startsWith("FAILED")) return "no answer";
  const exit = Schema.decodeUnknownExit(schema as typeof Item)(JSON.parse(answer));
  return exit._tag === "Success" ? "fits the old schema" : "DOES NOT FIT the old schema";
};

/**
 * The old program takes `add a` (m1), `add b` (m2, which may fail) and `undo` (m3). Then the new one opens the record.
 * The old caller sends m1, m2 and m3 again, then a new `add`, a new `undo` and its read.
 */
const move = async (before: Moves, after: Moves, payload: object = {}) => {
  const dir = folder();
  const [was, wasLayer] = pad(before);
  const old = await tryStart(dir, was, wasLayer);
  if (typeof old === "string") return { before: old };
  await old.how("add", { text: "a" }, "m1");
  await old.how("add", { text: "b" }, "m2");
  if (before.undo !== false) await old.how("undo", {}, "m3");
  if (before.count === "input") await old.how("count", {}, "m4");
  await old.kill();
  const taken = steps(dir);
  const [now, nowLayer] = pad(after);
  const p = await tryStart(dir, now, nowLayer);
  if (typeof p === "string") return { open: p };
  const fresh = end(await p.how("add", { text: "c", ...payload }, "m5"));
  const out = {
    open: "opened",
    "m1 again": end(await p.how("add", { text: "a" }, "m1")),
    "m2 again": end(await p.how("add", { text: "b" }, "m2")),
    "m3 again": end(await p.how("undo", {}, "m3")),
    "new steps for the old lines": steps(dir) - taken - 1,
    "a new add": `${fresh} (${fits(before.success ?? Item, fresh)})`,
    "a new undo": end(await p.how("undo", {}, "m6")),
    "the read count": flat(await p.query("count")),
    "count as an input": end(await p.how("count", {}, "m7")),
  };
  await p.kill();
  return out;
};

describe("experiment 3: the contract moves under a caller built against the old one", () => {
  it("control: nothing moves. Old lines sent again give their first answers and no step", async () => {
    expect(await move({}, {})).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3} (fits the old schema)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
  });
  it("(a) an input gets a new optional field", async () => {
    expect(
      await move({}, { payload: { text: Schema.String, tag: Schema.optionalKey(Schema.String) } }),
    ).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3} (fits the old schema)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
  });
  it("(a2) an input gets a new required field", async () => {
    expect(await move({}, { payload: { text: Schema.String, tag: Schema.String } }))
      .toMatchInlineSnapshot(`
      {
        "a new add": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{"~effectIssue":"~effectIssue","_tag":"Composite" ... (no answer)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{"~effectIssue":"~effectIssue","_tag":"Composite" ...",
        "m2 again": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{"~effectIssue":"~effectIssue","_tag":"Composite" ...",
        "m3 again": ""blocked"",
        "new steps for the old lines": -1,
        "open": "opened",
        "the read count": "2",
      }
    `);
  });
  it("(b) an input's answer gets a new required field", async () => {
    expect(
      await move(
        {},
        {
          success: Schema.Struct({ id: Schema.Int, at: Schema.Int }),
          answer: (id) => ({ id, at: 7 }),
        },
      ),
    ).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3,"at":7} (fits the old schema)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{"_tag":"SchemaError","message":"Missing key",
        "m2 again": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{"_tag":"SchemaError","message":"Missing key",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
  });
  it("(b2) an input's answer gets a new field with a decoding default", async () => {
    expect(
      await move(
        {},
        {
          success: Schema.Struct({
            id: Schema.Int,
            at: Schema.Int.pipe(Schema.withDecodingDefaultKey(Effect.succeed(0))),
          }),
          answer: (id) => ({ id, at: 7 }),
        },
      ),
    ).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3,"at":7} (fits the old schema)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1,"at":0}",
        "m2 again": "{"id":2,"at":0}",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
  });
  it("(c) a failure is added to an input", async () => {
    expect(await move({}, { limit: 2 })).toMatchInlineSnapshot(`
      {
        "a new add": "FAILED {"_id":"Cause","reasons":[{"_tag":"Fail","error":{"_tag":"Full","limit":2}}]} (no answer)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "2",
      }
    `);
  });
  it("(c2) a failure is taken away, and one is on record", async () => {
    expect(await move({ limit: 1 }, {})).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":2} (fits the old schema)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{"_tag":"SchemaError","message":"Expected \\"Unanswerable\\"",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "2",
      }
    `);
  });
  it("(d) the library's input answers a fourth word", async () => {
    const more = Schema.Literals(["undone", "changed", "blocked", "gone"]);
    const out = await move({}, { words: more, word: "gone" });
    expect(out).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3} (fits the old schema)",
        "a new undo": ""gone"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
    expect(fits(Words, (out as { "a new undo": string })["a new undo"])).toBe(
      "DOES NOT FIT the old schema",
    );
  });
  it("(d2) the library's input loses a word that is on record", async () => {
    expect(await move({}, { words: Schema.Literals(["undone", "changed"]), word: "changed" }))
      .toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3} (fits the old schema)",
        "a new undo": ""changed"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{"_tag":"SchemaError","message":"Expected \\"undone\\" | \\"changed\\""}}]}",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
  });
  it("(d3) an output gets a field: nothing of an output is on record, and the old schema reads past the field", () => {
    const Old = Schema.Struct({ of: Schema.String, edit: Schema.String });
    const exit = Schema.decodeUnknownExit(Old)({ of: "save", edit: "e1", by: "someone" });
    expect(exit._tag === "Success" ? flat(exit.value) : "refused").toMatchInlineSnapshot(
      `"{"of":"save","edit":"e1"}"`,
    );
  });
  it("(e) an input is removed", async () => {
    expect(await move({}, { undo: false })).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3} (fits the old schema)",
        "a new undo": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
  });
  it("(f) a read is added", async () => {
    expect(await move({}, { last: true })).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3} (fits the old schema)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
  });
  it("(f2) a read becomes an input", async () => {
    expect(await move({}, { count: "input" })).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3} (fits the old schema)",
        "a new undo": ""blocked"",
        "count as an input": "3",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": ""FAILED TypeError: read is not a function"",
      }
    `);
  });
  it("(f3) an input becomes a read, and a message of it is on record", async () => {
    expect(await move({ count: "input" }, {})).toMatchInlineSnapshot(`
      {
        "a new add": "{"id":3} (fits the old schema)",
        "a new undo": ""blocked"",
        "count as an input": "FAILED {"_id":"Cause","reasons":[{"_tag":"Die","defect":{}}]}",
        "m1 again": "{"id":1}",
        "m2 again": "{"id":2}",
        "m3 again": ""blocked"",
        "new steps for the old lines": 0,
        "open": "opened",
        "the read count": "3",
      }
    `);
  });
  it("what the record keeps of the contract at open: nothing a later open could check", async () => {
    const dir = folder();
    const [program, layer] = pad();
    const p = await tryStart(dir, program, layer);
    if (typeof p !== "string") await p.kill();
    expect(
      rows(dir, "steps/p")
        .filter(({ type }) => type === "opened")
        .map(({ body }) => Object.keys(body).toSorted().join(",")),
    ).toMatchInlineSnapshot(`
      [
        "args,changes,cursor,libraries,owner,program,renamed,versions",
      ]
    `);
  });
});
