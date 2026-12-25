/**
 * The rival's trap in the study: a new key of the one model with a value in `init`, and a record saved before it.
 * The second reservations maintainer's first attempt fell in it (16 of 33). Here that attempt runs unchanged on a
 * copy of the rival that fills a missing key from `init` (`Machine.ts`), and on the rival as it is (the control).
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Schema } from "effect";
import { describe, expect, it } from "vitest";

import { door } from "../door/rival.ts";
import { playAcross } from "../reservations/client/run.ts";
import { script } from "../reservations/client/script.ts";
import { reservations as first } from "../reservations/rival/reservations.ts";
import { changeChecks, startChecks } from "../reservations/tester/checks.ts";
import { reservations as attempt } from "./attempt.ts";
import { reservations as control } from "./control.ts";
import * as Mended from "./Machine.ts";

const fresh = () => mkdtempSync(join(tmpdir(), "fill-"));
const before = door(first);
const mended = door(attempt);
const plain = door(control);

describe("the control: the first attempt on the rival as it is", () => {
  it("a new record works", async () => {
    expect((await playAcross(plain, plain, -1)).first).toBeNull();
  });
  it("a record saved before the change does not open, and the message names the key", async () => {
    const dir = fresh();
    const old = await before(dir);
    await old.send("a", "claim", { room: "oak", hour: 9, who: "ada" });
    await old.close();
    const said = await plain(dir).then(
      () => "opened",
      (error) => String(error),
    );
    expect(said).toMatch(/NotOpened/);
    expect(said).toMatch(/Missing key at \["lines"\]/);
  });
});

changeChecks("the first attempt on the mended rival", before, mended);
startChecks("the first attempt on the mended rival", mended);

describe("the first attempt on the mended rival", () => {
  it("the unchanged client plays across a switch at every move", async () => {
    for (let n = 0; n <= script.length; n++)
      expect((await playAcross(before, mended, n)).first, `at ${n}`).toBeNull();
  });
});

describe("what the fill must not hide", () => {
  // A later version renames the key `holds` to `book` and says nothing more. The fill would give `book: []`.
  const Hold = Schema.Struct({ room: Schema.String, hour: Schema.Number, who: Schema.String });
  const R = Mended.model({ book: Schema.Array(Hold) });
  const renamed = Mended.make("reservations", {
    model: R.fields,
    init: () => ({ book: [] }),
    events: {},
    inputs: {},
    outputs: { count: R.output(Schema.Number, ({ book }) => book.length) },
  });

  it("a renamed key: the old record is refused at open by the old key, and nothing is dropped", async () => {
    const dir = fresh();
    const old = await before(dir);
    await old.send("a", "claim", { room: "oak", hour: 9, who: "ada" });
    await old.close();
    const said = await door(renamed)(dir).then(
      async (app) => `opened, count ${JSON.stringify(await app.read("count"))}`,
      (error) => String(error),
    );
    expect(said).toMatch(/NotOpened/);
    expect(said).toMatch(/holds/);
    // The first build still opens it, with the hold in place.
    const back = await before(dir);
    expect(await back.read("holder", { room: "oak", hour: 9 })).toEqual({ ok: "ada" });
    await back.close();
  });

  it("a new record of the renamed program works", async () => {
    const app = await door(renamed)(fresh());
    expect(await app.read("count")).toEqual({ ok: 0 });
    await app.close();
  });

  it("the smallest counterexample: a new key whose right value depends on the old data is filled wrong, in silence", async () => {
    // The next number for a hold. On a new record 1 is right. On a record with two holds it should be 3.
    const N = Mended.model({ holds: Schema.Array(Hold), next: Schema.Number });
    const numbered = Mended.make("reservations", {
      model: N.fields,
      init: () => ({ holds: [], next: 1 }),
      events: {},
      inputs: {},
      outputs: { next: N.output(Schema.Number, ({ next }) => next) },
    });
    const dir = fresh();
    const old = await before(dir);
    await old.send("a", "claim", { room: "oak", hour: 9, who: "ada" });
    await old.send("b", "claim", { room: "oak", hour: 10, who: "bo" });
    await old.close();
    const app = await door(numbered)(dir);
    // It opens, and it says 1. On the rival as it is, this open is refused and the author must think.
    expect(await app.read("next")).toEqual({ ok: 1 });
    await app.close();
  });
});
