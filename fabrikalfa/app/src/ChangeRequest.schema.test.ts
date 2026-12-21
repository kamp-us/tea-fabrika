import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Arbitrary, Option, Schema } from "effect";

import * as ChangeRequest from "./ChangeRequest.ts";
import * as Law from "./laws.test-support.ts";

it.prop(
  "P1 format: the strict decoder preserves signed change request fields and the fixed actions do not depend on them",
  {
    repository: Law.pick(Law.REPOSITORIES),
    number: Arbitrary.schema(
      Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 1_000_000 })),
    ),
    word: Law.askerName,
    request: Law.requestId,
  },
  ({ repository, number, word, request }) => {
    const on = { repository, number };
    const open = {
      _tag: "OpenChangeRequest",
      request,
      repository,
      source: `Work/${word}`,
      target: `Main-${word}`,
      title: `  **${word}** 漢字  `,
    };
    const supplied = { ...open, description: ` \t**${word}** café 漢字\n ` };
    const close = { _tag: "CloseChangeRequest", request, on, note: ` \t**${word}** café 漢字\n ` };
    for (const input of [open, supplied, close]) {
      const decoded: ChangeRequest.Wanted = Option.getOrThrow(ChangeRequest.decode(input));
      expect(decoded).toMatchObject(input);
      expect(Object.keys(decoded).sort()).toEqual(Object.keys(input).sort());
      expect(Option.isNone(ChangeRequest.decode({ ...input, actions: ["read", "comment"] }))).toBe(
        true,
      );
    }
    expect(Option.isNone(ChangeRequest.decode({ ...close, on: { ...on, extra: true } }))).toBe(
      true,
    );
    expect(ChangeRequest.actions).toEqual(["open", "close"]);
  },
  { arbitrary: { runs: runsFor({ fast: 20, full: 100 }), seed: Law.SEED } },
);
