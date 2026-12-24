// The pack's own checks of a commit id and of a list of them (ticket 4742). Git says what a commit id is, and checks.ts takes that check.
import { expect, expectTypeOf, it } from "@effect/vitest";
import { CommitId as GitCommitId } from "@kalfa/git/CommitId";
import { Program } from "@kalfa/program";
import { runsFor } from "@kalfa/quality/vitest";
import { Result, Schema } from "effect";

import * as checks from "./checks.ts";

const { CommitId, CommitIds } = checks;
const hex = Schema.Literals([..."0123456789abcdef"]);
const digits = Schema.Array(hex).check(Schema.isMinLength(40), Schema.isMaxLength(40));

/** Every way to break one good id, each at the drawn place where it has one. */
const broken = (id: string, at: number) => {
  const put = (text: string) => id.slice(0, at) + text + id.slice(at + 1);
  return [
    id.slice(0, at) + id.slice(at + 1),
    id.slice(0, at) + "0" + id.slice(at),
    ...["g", "A", " ", "\n"].map(put),
    " " + id,
    id + " ",
    id + "\n",
    id + "\n" + id,
    (id + id).slice(0, 64),
    "",
    1,
    null,
    undefined,
    [id],
  ];
};

// Plants: take 39 digits; take an empty list; drop the `u` flag of git's pattern, which takes the pattern out of the JSON Schema.
it.prop(
  "K1 property: a commit id is 40 lowercase hex digits, a list of them is never empty, and both are typed and shown as before",
  {
    digits,
    ids: Schema.Array(digits),
    at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 39 })),
  },
  ({ digits, ids: drawn, at }) => {
    expectTypeOf<typeof CommitId.Type>().toEqualTypeOf<string>();
    expectTypeOf<typeof CommitIds.Type>().toEqualTypeOf<ReadonlyArray<string>>();
    const id = digits.join("");
    const ids = drawn.map((one) => one.join(""));
    const [one, many] = [Schema.is(CommitId), Schema.is(CommitIds)];
    expect(one(id)).toBe(true);
    expect(many(ids)).toBe(ids.length > 0);
    expect(many([...ids, id])).toBe(true);
    const place = at % (ids.length + 1);
    for (const wrong of broken(id, at)) {
      expect(one(wrong), JSON.stringify(wrong)).toBe(false);
      expect(many([...ids.slice(0, place), wrong, ...ids.slice(place)])).toBe(false);
    }
    expect(many(id)).toBe(false);
  },
  { arbitrary: { runs: runsFor({ fast: 20, full: 200 }) } },
);

it("K1 format: an agent and a script read both checks as before", () => {
  const { args } = Result.getOrThrow(
    Program.inspect(
      Program.make("sample", {
        args: { commit: CommitId },
        inputs: {},
        events: {},
        outputs: {},
        startup: { actions: [] },
        needs: [],
      }),
    ),
  );
  expect(args).toEqual({ commit: { type: "commit" } });
  const shown = {
    dialect: "draft-2020-12",
    definitions: { commit: { type: "string", pattern: "^[0-9a-f]{40}$" } },
  };
  const commit = { $ref: "#/$defs/commit" };
  expect(Schema.toJsonSchemaDocument(CommitId)).toEqual({ ...shown, schema: commit });
  expect(Schema.toJsonSchemaDocument(CommitIds)).toEqual({
    ...shown,
    schema: { type: "array", items: commit, minItems: 1 },
  });
});

// Fixed: the module has a closed list of exports. Plant: export git's own check beside the two, under any name. Lint refuses git's other names.
it("K2 scenario: checks.ts hands out neither form of git's own check", () => {
  const own = new Set<unknown>([GitCommitId, GitCommitId.schema]);
  for (const [name, value] of Object.entries(checks)) expect(own.has(value), name).toBe(false);
});
