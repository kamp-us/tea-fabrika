/** Guard (c) inside the kernel (`outdated.patch`). It runs only in the patched copy that `patched.sh` makes. */
import { Schema } from "effect";
import { expect, it } from "vitest";

import { folder, tryStart } from "../w-replace/kit.ts";
import { type Moves, pad } from "../w-replace/pad.ts";

const replay = async (before: Moves, after: Moves) => {
  const dir = folder();
  const old = await tryStart(dir, ...pad(before));
  if (typeof old === "string") throw new Error(old);
  await old.how("add", { text: "a" }, "m1");
  await old.how("add", { text: "b" }, "m2");
  await old.kill();
  const p = await tryStart(dir, ...pad(after));
  if (typeof p === "string") throw new Error(p);
  const out = [await p.how("add", { text: "a" }, "m1"), await p.how("add", { text: "b" }, "m2")];
  // Recovery: the process goes on, and the same replay says the same thing again.
  out.push(await p.how("add", { text: "c" }, "m9"), await p.how("add", { text: "a" }, "m1"));
  await p.kill();
  return out.map((text) => text.replace(/.*"reasons":/, "").slice(0, 90));
};

it.skipIf(process.env.KERNEL_PATCHED !== "1")(
  "an answer and a failure that no longer read are a refusal with the reason outdated, twice the same",
  async () => {
    const outdated = '[{"_tag":"Fail","error":{"_tag":"StepRefused","reason":"outdated"}}]}}';
    const moved = await replay({}, { success: Schema.String, answer: (id) => `${id}` });
    expect([moved[0], moved[1], moved[3]]).toEqual([outdated, outdated, outdated]);
    expect(moved[2]).toContain('"Success","value":"3"');
    const gone = await replay({ limit: 1 }, {});
    expect([gone[1], gone[3]]).toEqual([outdated, gone[0]]);
    expect(gone[0]).toContain("Success");
  },
);
