/** Eight kinds of value and four more, through every way in and out, at once and from a new copy after a kill. */
import { describe, expect, it } from "vitest";

import * as lab from "../../../../candidates/joined/kalfa/index.ts";
import * as refusing from "./kernel-refuse/index.ts";
import * as mended from "./kernel/index.ts";
import { eight, type Kernel, more, ways } from "./kit.ts";

const wrong = async (kernel: Kernel, [, schema, value]: (typeof eight)[number]) =>
  Object.fromEntries(
    Object.entries(await ways(kernel, schema, value)).filter(([, said]) => said !== "same"),
  );
const EVENT = "an event, from `events`";
const WORK = "outside work: its payload";
/** A command takes fields alone, by its types. Past them it does not open, or does not run. */
const noFields = { [WORK]: expect.stringMatching(/^ERROR .*Cannot read properties of undefined/) };
/** What does not come back, by kind. Every way that is not named here gave the same value, both times. */
const lost: Record<string, Record<string, unknown>> = {
  "plain text": { [EVENT]: '{"0":"a","1":"b","2":"c"}', ...noFields },
  "a list": { [EVENT]: '{"0":1,"1":2}', ...noFields },
  "its own _tag": { [EVENT]: '{"heard":{"_tag":"inner","n":1}}' },
};

describe("the eight kinds", () => {
  for (const kind of eight) {
    it(`${kind[0]}, on the lab's kernel`, async () => {
      expect(await wrong(lab, kind)).toEqual(lost[kind[0]] ?? {});
    });
    it(`${kind[0]}, on the mended kernel`, async () => {
      const { [EVENT]: _, ...rest } = lost[kind[0]] ?? {};
      expect(await wrong(mended as unknown as Kernel, kind)).toEqual(rest);
    });
    it(`${kind[0]}, on the kernel that refuses`, async () => {
      const { [EVENT]: bad, ...rest } = lost[kind[0]] ?? {};
      const refused = expect.stringMatching(/^ERROR Error: the event "told" of x must be fields/);
      expect(await wrong(refusing as unknown as Kernel, kind)).toEqual(
        bad === undefined ? rest : { [EVENT]: refused, ...rest },
      );
    });
  }
});

/** Where a record is plain JSON text: every way but a view and the arguments, which the host gives again each time. */
const minusZero = {
  [EVENT]: '{"n":0}',
  "an input's payload": '{"n":0}',
  "an input's reply": 'same / later: {"n":0}',
  "a declared failure": 'same / later: {"n":0}',
  "a saved state": 'same / later: {"n":0}',
  [WORK]: 'same / later: {"n":0}',
  "outside work: its answer": 'same / later: {"n":0}',
  "outside work: its failure": 'same / later: {"n":0}',
};
const five = Object.fromEntries(
  Object.keys(minusZero).map((way) => [way, expect.stringMatching(/\{"v":"5n"\}$/)]),
);

describe("four more kinds, the same on both", () => {
  for (const kernel of [lab, mended] as unknown as ReadonlyArray<Kernel>)
    for (const kind of more)
      it(`${kind[0]}, on ${(kernel as unknown) === lab ? "the lab's kernel" : "the mended kernel"}`, async () => {
        const wanted =
          kind[0] === "minus zero" ? minusZero : kind[0].startsWith("the text") ? five : {};
        expect(await wrong(kernel, kind)).toEqual(wanted);
      });
});
