// L17 of the Records service (ticket 2268, fix round 1): the heading summary's cost. A record's body can be long (the
// largest plan, when plans were records, ran to 190 KB), and its summary needs only its first level-one heading, so
// the reader hands the Markdown parser no more of a body than the text through that heading's line. The parser is
// watched by wrapping `@kalfa/markdown`'s `parse`, which this file alone does.
import { expect, it } from "@effect/vitest";
import * as Markdown from "@kalfa/markdown/Markdown";
import { runsFor } from "@kalfa/quality/vitest";
import { Effect, Option } from "effect";
import { vi } from "vitest";

import { titledBody } from "./RecordKind.bodies.test-support.ts";
import { blocks, HEADING_KIND, recordsLayer, SETTINGS } from "./Records.files.test-support.ts";
import { Records } from "./Records.ts";

vi.mock("@kalfa/markdown/Markdown", async (importOriginal) => {
  const original = await importOriginal<typeof import("@kalfa/markdown/Markdown")>();

  return { ...original, parse: vi.fn(original.parse) };
});

const check = (fast: number, full: number) => ({
  arbitrary: { seed: 2268, runs: runsFor({ fast, full }) },
});

// Plant: parse the whole body, as the first build did.
it.effect.prop(
  "L17: for a body whose title, ATX or setext, sits at the root with no `[` in it, the parser is handed the body once, and no more of it than the text through the title's line, however long the rest is and whatever definitions follow",
  { drawn: titledBody },
  ({ drawn }) =>
    Effect.gen(function* () {
      const parse = vi.mocked(Markdown.parse);

      parse.mockClear();

      const listed = yield* Effect.gen(function* () {
        return yield* (yield* Records).list(HEADING_KIND.name);
      }).pipe(
        Effect.provide(
          recordsLayer({
            files: { [SETTINGS]: blocks([HEADING_KIND]), [`${HEADING_KIND.path}a.md`]: drawn.body },
          }),
        ),
      );

      expect(listed.map((record) => Option.getOrUndefined(record.summary))).toEqual([drawn.title]);
      expect(parse.mock.calls.length, "parses").toBe(1);
      expect(parse.mock.calls[0]?.[0].length ?? 0, "text handed to the parser").toBeLessThanOrEqual(
        drawn.through,
      );
    }),
  check(50, 200),
);
