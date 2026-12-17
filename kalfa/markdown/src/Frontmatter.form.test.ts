// Ticket 1926: reading and writing a Markdown file's frontmatter against a Schema. Laws F2, F11, F12 and F2's anchor check here.
//
// The laws run in five files by law group, so each group runs in its own worker (ticket 2813): Frontmatter.test.ts holds F1 under S1
// over the data, F1 over the long fixed pieces, W1, F9 and F10; Frontmatter.split.test.ts F1 under S1 over the bodies, F3, F3 over the
// long fixed pieces, and F4; Frontmatter.shapes.test.ts F1 under S2 to S5; Frontmatter.form.test.ts F2 and F11, each also over the long
// fixed pieces, F12 and F2's anchor check; Frontmatter.refused.test.ts F5 and F6, each also over the long fixed pieces, F7, F8 and F13.
// Their shared helpers are in Frontmatter.checks.test-support.ts.
import { expect, it } from "@effect/vitest";
import { deepStrictEqual, strictEqual } from "@effect/vitest/utils";
import { Effect, Result, Schema, Tracer } from "effect";
import { CST, isAlias, isCollection, isScalar, Lexer, parseDocument, visit } from "yaml";

import {
  at,
  GROUPS,
  labeled,
  missing,
  pinnedRun,
  runs,
  writeOk,
} from "./Frontmatter.checks.test-support.ts";
import * as Support from "./Frontmatter.test-support.ts";
import * as Frontmatter from "./Frontmatter.ts";

const FENCES = new Set(["---", "---\r", "..."]);

// Whether YAML text holds an anchor or an alias, from yaml's own lexer. Every anchor and alias yaml's reading makes comes
// from a lexeme of that type; the lexeme right after a scalar mark is that scalar's own text, never one of them.
const anchored = (yaml: string): boolean => {
  let scalar = false;

  for (const lexeme of new Lexer().lex(yaml)) {
    if (scalar) {
      scalar = false;
      continue;
    }

    const type = CST.tokenType(lexeme);

    if (type === "scalar") {
      scalar = true;
    } else if (type === "anchor" || type === "alias") {
      return true;
    }
  }

  return false;
};

// F2's first check, read whole by yaml's composer: the reference T4 holds `anchored` to.
const composedAnchor = (yaml: string): boolean => {
  let found = false;

  visit(parseDocument(yaml, { version: "1.2", schema: "core" }), {
    Node(_key, node) {
      if (isAlias(node) || ((isScalar(node) || isCollection(node)) && node.anchor !== undefined)) {
        found = true;
      }
    },
  });

  return found;
};

// One text for each place an anchor, an alias or a look-alike can sit: each is a kind of token, not a range of values.
const WITH_ANCHOR = [
  "a: &x 1\nb: *x\n",
  "a: &x\n",
  "&k key: 1\n",
  "? &k [a]\n: 1\n",
  "a: [&x 1, *x]\n",
  "a: {&k b: 1}\n",
  "a: !!str &x b\n",
  "a: &x !!str b\n",
  "- &x a\n- *x\n",
  "a: &x |\n  text\n",
  "&top\na: 1\n",
  "a: *x\n",
  "- *x\n",
  "[*x]\n",
  `${Support.UNREAD.find((unread) => unread.name === "an alias bomb")?.lines.join("\n") ?? expect.unreachable("no alias bomb")}\n`,
];

const WITHOUT_ANCHOR = [
  "a: '&x'\n",
  'a: "*x"\n',
  "a: x&y\n",
  "a: x*y\n",
  "a: |\n  &x\n  *y\n",
  "|\n&x\n",
  "'&k': 1\n",
  "# &x\na: 1\n",
];

// T4. Plants on `anchored` (run once, never kept): look only for `alias`, `a: &x` red; look only for `anchor`, `a: *x` red; drop the skip
// after a scalar mark, `|\n&x\n` red; look for `&` in the text, `a: '&x'` red.
it("pinned: F2's anchor check finds every anchor and alias yaml's reading makes, and none in text", () => {
  for (const [texts, has] of [
    [WITH_ANCHOR, true],
    [WITHOUT_ANCHOR, false],
  ] as const) {
    for (const text of texts) {
      strictEqual(composedAnchor(text), has, `yaml's reading of ${JSON.stringify(text)}`);
      strictEqual(anchored(text), has, `the check on ${JSON.stringify(text)}`);
    }
  }
});

// F2's checks over one run's variants; `wide` takes the long fixed pieces of the pools too.
const form = (run: Support.Run, wide: boolean): void => {
  const checked: Array<string> = [];

  for (const variant of [
    ...Support.dataVariants(run.seeds, wide),
    ...Support.bodyVariants(run.seeds),
  ]) {
    const data = Support.jsonData(run.json, variant.pools);
    const text = writeOk(data, variant.body, Support.S1, variant.group);
    const tail = `---\n${variant.body}`;

    strictEqual(text.startsWith("---\n"), true, `${variant.group}: opens with a fence`);
    strictEqual(text.endsWith(tail), true, `${variant.group}: ends with a fence and the body`);

    const yaml = text.slice(4, text.length - tail.length);

    for (const line of yaml.split("\n")) {
      strictEqual(
        FENCES.has(line),
        false,
        `${variant.group}: a written line is ${JSON.stringify(line)}`,
      );
    }

    strictEqual(anchored(yaml), false, `${variant.group}: an anchor or alias was written`);
    strictEqual(
      writeOk({}, variant.body, Support.S1, variant.group),
      `---\n---\n${variant.body}`,
      `${variant.group}: the empty map`,
    );
    checked.push(variant.group, ...Support.jsonReached(data));
  }

  deepStrictEqual(missing(checked, GROUPS), [], "groups never checked in this run");
};

// F2. Plants: leave aliasDuplicateObjects at yaml's default, so (s) writes `&a1`, red; write `{}` for the empty map, red.
it.prop(
  "F2 the file's form: two fences, YAML with no fence line and no anchor, then the body byte for byte",
  { run: Support.run },
  ({ run }) => form(run, false),
  runs(200),
);

// F2 on the wide variants. Plant (run once, never kept): `write` anchors a text that holds 5,000 `x`s as `&w`: red here, and the property,
// whose pieces are 4,999 at most, stays green.
it.effect("pinned: F2 the file's form over the long fixed pieces of every group", () =>
  Effect.map(pinnedRun, (run) => form(run, true)),
);

// F11's checks over one run's variants; `wide` takes the long fixed pieces of the pools too.
const lineEnds = (run: Support.Run, wide: boolean) =>
  Effect.gen(function* () {
    const checked: Array<string> = [];

    for (const variant of [
      ...Support.dataVariants(run.seeds, wide),
      ...Support.bodyVariants(run.seeds),
    ]) {
      const data = Support.jsonData(run.json, variant.pools);
      const text = writeOk(data, variant.body, Support.S1, variant.group);
      const head = text.slice(0, text.length - variant.body.length).replaceAll("\n", "\r\n");
      const file = yield* labeled(
        variant.group,
        Frontmatter.read(`${head}${variant.body}`, Support.S1),
      );

      deepStrictEqual(file.data, data, `${variant.group}: data`);
      strictEqual(file.body, variant.body, `${variant.group}: body`);
      checked.push(variant.group);
    }

    deepStrictEqual(
      missing(checked, Support.TEXT_REQUIRED),
      [],
      "groups never checked in this run",
    );
  });

// F11. Plant: take a fence only when the line is exactly `---`, red.
it.effect.prop(
  "F11 line ends do not change data: the same file with CRLF through the closing fence reads the same",
  { run: Support.run },
  ({ run }) => lineEnds(run, false),
  runs(100),
);

// F11 on the wide variants. Plant (run once, never kept): `read` drops the data when a CRLF frontmatter line holds 5,000 `x`s: red here,
// and the property, whose pieces are 4,999 at most, stays green.
it.effect("pinned: F11 line ends over the long fixed pieces of every group", () =>
  Effect.flatMap(pinnedRun, (run) => lineEnds(run, true)),
);

// F12. Plants: name the span `Frontmatter.read`, red; annotate the body on it, red. `split` and `write` are plain calls, so a span
// of theirs could only come from a call made inside `read`: none is seen here, and none can be planted without changing their types.
it.effect.prop(
  "F12 the span: read ends one span named markdown.frontmatter.read, on success and on each failure, with no file text in it",
  { run: Support.run },
  ({ run }) =>
    Effect.gen(function* () {
      const marker = `zq${run.picks[0] ?? 0}x${run.picks[1] ?? 0}q`;
      const body = `# ${marker}\n`;
      const Note = Schema.Struct({ note: Schema.String });

      const files: ReadonlyArray<readonly [string, string, Schema.Codec<unknown, unknown>]> = [
        [
          "success",
          Result.getOrThrow(Frontmatter.write({ data: { note: marker }, body }, Note)),
          Note,
        ],
        ["no frontmatter", `${marker}\n`, Note],
        ["syntax", `---\n\t${marker}: 1\n---\n${body}`, Note],
        ["value", `---\n- ${marker}\n---\n${body}`, Note],
        ["schema", `---\nnote: 5\nother: ${marker}\n---\n${body}`, Note],
      ];

      for (const [name, text, schema] of files) {
        const spans: Array<Tracer.NativeSpan> = [];

        const tracer = Tracer.make({
          span(options) {
            const span = new Tracer.NativeSpan(options);

            spans.push(span);

            return span;
          },
        });

        yield* Effect.exit(Frontmatter.read(text, schema)).pipe(Effect.withTracer(tracer));

        // Calls that are not an Effect make no span, whatever the text.
        yield* Effect.sync(() => {
          Frontmatter.split(text);
          Frontmatter.write({ data: { note: marker }, body }, Note);
        }).pipe(Effect.withTracer(tracer));

        strictEqual(spans.length, 1, `${name}: spans made`);

        const span = at(spans, 0);

        strictEqual(span.name, "markdown.frontmatter.read", name);
        strictEqual(span.status._tag, "Ended", `${name}: ended`);

        for (const [attribute, value] of span.attributes) {
          strictEqual(
            `${attribute}=${String(value)}`.includes(marker),
            false,
            `${name}: attribute ${attribute} holds file text`,
          );
        }

        for (const [event, , attributes] of span.events) {
          strictEqual(
            `${event} ${JSON.stringify(attributes)}`.includes(marker),
            false,
            `${name}: an event holds file text`,
          );
        }
      }
    }),
  runs(100),
);
