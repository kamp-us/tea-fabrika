import { expect, it } from "@effect/vitest";
import { runsFor } from "@kalfa/quality/vitest";
import { Schema } from "effect";

import { answerRules, readAnswer, split } from "./PlanAnswer.ts";

const depth = { arbitrary: { runs: runsFor({ fast: 40, full: 400 }) } };
const upTo = (most: number, least = 0) =>
  Schema.Int.check(Schema.isBetween({ minimum: least, maximum: most }));

// ---- A1: cutting

/** What a code block can stand in: the mark of a list, the mark of a quote, or an indent. */
const Within = Schema.Literals(["- ", "* ", "+ ", "-\t", "1. ", "12) ", ">", "> ", "  "]);
/** How the first line of such a block starts, and how each line after it does. */
const startsOf = (within: readonly (typeof Within.Type)[]) => ({
  first: within.join(""),
  rest: within.map((mark) => (mark.startsWith(">") ? mark : mark.replaceAll(/\S/gu, " "))).join(""),
});

const Kind = Schema.Literals(["heading", "code", "nested", "inline", "long", "lines"]);
const Block = Schema.Struct({
  kind: Kind,
  size: upTo(6, 1),
  fence: Schema.Literals(["```", "~~~~", "`````"]),
  wide: Schema.Boolean,
  /** Whether a code block ends with a longer fence than it starts with. */
  longer: Schema.Boolean,
  /** What a nested code block stands in, from the outside in. */
  within: Schema.Array(Within).check(Schema.isMaxLength(2)),
  /** Whether a blank line follows. */
  gap: Schema.Boolean,
});

interface Place {
  readonly at: number;
  /** 4 a heading, 3 the line after a blank one, 2 any other line outside a code block, 1 a line inside one. */
  readonly rank: number;
}
/** The text of the drawn blocks, and every line start with what the generator knows of it. */
function draw(blocks: readonly (typeof Block.Type)[]) {
  let text = "";
  let blank = false;
  const places: Place[] = [];
  const line = (words: string, rank: number) => {
    places.push({ at: text.length, rank: rank === 2 && blank ? 3 : rank });
    text += words + "\n";
    blank = false;
  };
  for (const { kind, size, fence, wide, longer, within, gap } of blocks) {
    const words = (wide ? "\u{1F680}ü " : "word ").repeat(size);
    if (kind === "heading") line("#".repeat(size) + " Title", 4);
    // Code on one line opens no block, however many backticks it has.
    if (kind === "inline") line("```" + words + "```", 2);
    if (kind === "long") line(words.repeat(4), 2);
    if (kind === "lines") for (let i = 0; i < size; i++) line("- " + words, 2);
    if (kind === "code" || kind === "nested") {
      const nested = within.length ? startsOf(within) : { first: "      ", rest: "      " };
      const { first, rest: pad } = kind === "nested" ? nested : { first: "", rest: "" };
      // Only a fence of backticks may have none in the words after it.
      line(first + fence + (fence.startsWith("~") ? "md `x`" : "md"), 2);
      line("## Not a heading", 1);
      line("", 1);
      // A shorter fence, another kind of fence and a fence with words after it do not end the block.
      line(pad + fence.slice(1), 1);
      line(pad + (fence.startsWith("~") ? "```" : "~~~"), 1);
      line(pad + fence + "sh", 1);
      for (let i = 0; i < size; i++) line(words, 1);
      line(pad + fence + (longer ? fence[0]! : ""), 1);
    }
    if (gap) {
      line("", 2);
      blank = true;
    }
  }
  return { text, places };
}

it.prop(
  "A1 cutting loses nothing, every part fits, and the best place in reach is taken",
  { blocks: Schema.Array(Block).check(Schema.isMinLength(1)), share: upTo(5, 1), more: upTo(9) },
  ({ blocks, share, more }) => {
    const { text, places } = draw(blocks);
    // A run of blanks as long as a whole part has no good cut. The longest one drawn is 8.
    const limit = Math.max(12, Math.ceil(text.length / share) + more);
    const parts = split(text, limit);
    expect(parts.join("")).toBe(text);
    const end = text.trimEnd().length;
    let start = 0;
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(limit);
      expect(part.trim()).not.toBe("");
      expect(/\p{Surrogate}/u.test(part)).toBe(false);
      const cut = start + part.length;
      if (cut < text.length) {
        // A place that leaves only blanks on one side is none: no row holds a blank part.
        const reach = places.filter(
          ({ at }) => at <= start + limit && at < end && !!text.slice(start, at).trim(),
        );
        const best = Math.max(0, ...reach.map(({ rank }) => rank));
        expect(places.find(({ at }) => at === cut)?.rank ?? 0).toBe(best);
        // It cuts only when the rest does not fit.
        expect(text.length - start).toBeGreaterThan(limit);
      }
      start = cut;
    }
  },
  depth,
);

it("vector: a text that fits is one part, and one long line is cut without breaking a character", () => {
  expect(split("# Plan\n\n## A\nb\n", 15)).toEqual(["# Plan\n\n## A\nb\n"]);
  expect(split("# Plan\na\n## A\nb\n", 10)).toEqual(["# Plan\na\n", "## A\nb\n"]);
  expect(split("ab\u{1F680}cd", 3)).toEqual(["ab", "\u{1F680}c", "d"]);
  // The blank end stays with the last words: no row holds a blank part.
  expect(split("one\n\ntwo\n\n", 9)).toEqual(["one\n\n", "two\n\n"]);
  expect(split("ab\ncd\n\n", 6)).toEqual(["ab\n", "cd\n\n"]);
  expect(split("abcdef\n\n", 6)).toEqual(["abcde", "f\n\n"]);
  // With no other limit, a part has at most 60,000 characters.
  expect(split("a".repeat(60_001)).map((part) => part.length)).toEqual([60_000, 1]);
});

// ---- L1: code blocks

const Fenced = Schema.Struct({
  /** From the outside in. None is a line of its own. */
  within: Schema.Array(Within).check(Schema.isMaxLength(4)),
  mark: Schema.Literals(["`", "~"]),
  length: upTo(6, 3),
  longer: upTo(2),
  words: Schema.Literals(["", "ts", " md title"]),
  /** What stands in the code and does not end it: any of the lines that `inside` makes. */
  holds: Schema.Array(upTo(8)).check(Schema.isMaxLength(5)),
  /** What follows. The last ones hold a fence that opens nothing. */
  after: Schema.Literals([
    "",
    "\n",
    "Words.\n",
    "- an item\n",
    "> a quote\n",
    "Use ``` here.\n",
    "-```ts\n",
    "1.```\n",
    "1234567890. ```\n",
    "- ```x``` is code\n",
  ]),
});
/** One line of code that no reader may take for the end of its block, or for a heading of the text. */
const inside = (fence: string, at: number) =>
  [
    "const a = 1;",
    "",
    "# Plan",
    "# Files this plan relies on",
    fence.slice(1),
    (fence.startsWith("~") ? "`" : "~").repeat(fence.length),
    fence + "ts",
    "- " + fence,
    "> " + fence,
  ][at]!;

// Plants: a fence alone on its line opens; no quote before the end; an end after a list mark; an end at any depth of quotes; any number
// of digits; a list mark without a blank.
it.prop(
  "L1 everything outside a code block is found, wherever the block starts and whatever follows it",
  { blocks: Schema.Array(Fenced).check(Schema.isMinLength(1), Schema.isMaxLength(5)) },
  ({ blocks }) => {
    let text = "# Plan\nx\n";
    const headings: number[] = [];
    const code: number[] = [];
    for (const { within, mark, length, longer, words, holds, after } of blocks) {
      const { first, rest } = startsOf(within);
      const fence = mark.repeat(length);
      text += first + fence + words + "\n";
      for (const at of holds) {
        code.push(text.length);
        text += rest + inside(fence, at) + "\n";
      }
      code.push(text.length);
      text += rest + fence + mark.repeat(longer) + "\n" + after;
      headings.push(text.length);
      text += "## Next\n";
    }
    text += "\n# Files this plan relies on\n\n- a/b.ts\n";
    const shown = JSON.stringify(text);
    expect(readAnswer(text), shown).toEqual({
      _tag: "plan",
      text,
      files: { _tag: "listed", files: [{ path: "a/b.ts", isNew: false }] },
    });
    // A cut goes to the last heading in reach, and to a line of code only when nothing else is there.
    for (const at of headings) expect(split(text, at)[0]!.length, shown).toBe(at);
    for (const at of code) expect(split(text, at)[0]!.length, shown).not.toBe(at);
  },
  { arbitrary: { runs: runsFor({ fast: 300, full: 5_000 }) } },
);

it("L1 vector: the list of files after a code block on a list line", () => {
  const plan = "# Plan\n\n- ```sh\n  run\n  ```\n\n# Files this plan relies on\n\n- a/b.ts\n";
  expect(readAnswer(plan)).toMatchObject({
    files: { _tag: "listed", files: [{ path: "a/b.ts", isNew: false }] },
  });
});

it("vector: a longer fence ends a code block, and code within one line starts none", () => {
  const longer = ["a\n```\n## no\n`````\n", "## B\nb\n"];
  expect(split(longer.join(""), 20)).toEqual(longer);
  const oneLine = ["a\n```x```\n", "## B\nb\n"];
  expect(split(oneLine.join(""), 12)).toEqual(oneLine);
});

// ---- A2 and A6: reading

const limits = { bytes: 2_000, part: 500, choices: 3, files: 5 };
const Path = Schema.Struct({
  folder: Schema.Literals(["kalfa/os/src", "a b/ü", "docs", ".kalfa"]),
  isNew: Schema.Boolean,
  ticks: Schema.Boolean,
  bullet: Schema.Literals(["-", "*"]),
});
const Answer = {
  before: Schema.Literals(["", "I read the ticket.\n\n", "Notes\n```\n# Plan\n```\n## Plan\n"]),
  body: Schema.Literals([
    "One step.",
    "Two \u{1F680} steps.\r\n\r\n- a\r\n- b",
    "See:\n\n```md\n# Plan\n# Question\n# Files this plan relies on\n- x\n```\n\nDone.",
    "## Choice: none\n\nNot a choice here.",
  ]),
  paths: Schema.Array(Path).check(Schema.isMinLength(1), Schema.isMaxLength(limits.files)),
  picks: Schema.Array(
    Schema.Struct({
      prepared: Schema.Boolean,
      gap: Schema.Boolean,
      /** How a prepared pick starts. Its first line keeps its indent. */
      lead: Schema.Literals(["", "    code\n\n", "  - item\n  - more\n", "\tcode\r\n"]),
    }),
  ).check(Schema.isMinLength(2), Schema.isMaxLength(limits.choices)),
};
type Drawn = { readonly [K in keyof typeof Answer]: (typeof Answer)[K]["Type"] };
const heading = "# Files this plan relies on\n";

function build({ before, body, paths, picks }: Drawn) {
  const listed = paths.map(({ folder, isNew }, i) => ({ path: folder + "/f" + i + ".ts", isNew }));
  const rows = listed.map(({ path, isNew }, i) => {
    const { ticks, bullet } = paths[i]!;
    return bullet + " " + (isNew ? "new: " : "") + (ticks ? "`" + path + "`" : path) + "\n";
  });
  const plan = "# Plan\n\n" + body + "\n\n";
  const names = ["support", "Outside-2", "no_help"];
  const choices = picks.map(({ prepared, lead }, i) => ({
    name: names[i]!,
    means: "Our page " + i + ".",
    ...(prepared ? { prepared: lead + "Write page " + i + ".\n\n```\n## Choice: x\n```" } : {}),
  }));
  const choice = (name: string, means: string, prepared?: string, gap = true) =>
    "## Choice: " +
    name +
    (gap ? "\n\n" : "\n") +
    means +
    "\n\n" +
    (prepared ? "### Then" + (gap ? "\n \r\n\n" : "\n") + prepared + " \n\n" : "");
  const asked = "Where does Help go?";
  const question =
    "# Question\n" +
    asked +
    "\n\n" +
    choices
      .map(({ name, means, prepared }, i) => choice(name, means, prepared, picks[i]!.gap))
      .join("");
  return { before, plan, rows, listed, question, asked, choices, choice };
}

it.prop(
  "A2 an answer is read whole, as a plan or as a question with its choices",
  Answer,
  (drawn) => {
    const { before, plan, rows, listed, question, asked, choices } = build(drawn);
    const text = plan + heading + "\n" + rows.join("");
    const files = { _tag: "listed", files: listed };
    expect(readAnswer(before + text, limits)).toEqual({ _tag: "plan", text, files });
    expect(readAnswer(before + question + text, limits)).toEqual({
      _tag: "question",
      question: asked,
      choices,
      text,
      files,
    });
  },
  depth,
);

it.prop(
  "A2 one fault makes the whole answer malformed",
  Answer,
  (drawn) => {
    const { before, plan, rows, question, choices, choice } = build(drawn);
    const list = heading + rows.join("");
    const ask = (...faulty: readonly string[]) =>
      "# Question\nWhere?\n\n" + faulty.join("") + plan + list;
    const good = choice("support", "Ours.");
    const other = choice("outside", "Theirs.");
    expect(readAnswer(ask(good, other), limits)).toMatchObject({ _tag: "question" });
    // The longest question, meaning and name still fit. One character more is a fault below.
    const [name, means] = ["n".repeat(30), "m".repeat(100)];
    const longest = ask(good, choice(name, means)).replace("Where?", "w".repeat(300));
    expect(readAnswer(longest, limits)).toMatchObject({
      question: "w".repeat(300),
      choices: [{ name: "support" }, { name, means }],
    });
    const faults: Record<string, string> = {
      "no marker": before + "Here is my plan.\n" + list,
      nothing: "",
      "marker in a code block": "```\n" + plan + "```\n",
      "marker with other words": plan.replace("# Plan", "# Plan B") + list,
      "plan twice": plan + plan + list,
      "question twice": question + question + plan + list,
      "question after the plan": plan + question + list,
      "question without a plan": question,
      "blank plan": "# Plan\n \n\t\n" + list,
      "blank plan, no list": "# Plan\n",
      "blank plan after a question": question + "# Plan\n\n" + list,
      "no question": question.replace("Where does Help go?", " ") + plan + list,
      "question on two lines": ask("And why?\n\n", good, other),
      "question too long": ask(good, other).replace("Where?", "w".repeat(301)),
      "no choice": ask(),
      "one choice": ask(good),
      "too many choices": ask(good, other, choice("c", "C."), choice("d", "D.")),
      "same name": ask(good, other, good),
      "same name in capitals": ask(good, choice("Support", "Theirs.")),
      "no meaning": ask(good, "## Choice: b\n\n### Then\nx\n\n"),
      "meaning on two lines": ask(good, choice("b", "One.\nTwo.")),
      "meaning too long": ask(good, choice("b", "m".repeat(101))),
    };
    for (const name of ["", "two words", "-flag", "9", "a.b", "@a", "ü", "a".repeat(31)])
      faults["name " + name] = ask(good, choice(name, "Named."));
    for (const hidden of ["\0", "\u001B[31m", "\u202E", "\u200B", "\u2028", "\uFEFFx", "\uD800"]) {
      const code = hidden.codePointAt(0)!.toString(16);
      faults["hidden in the question " + code] = ask(good, other).replace(
        "Where?",
        "Wh" + hidden + "re?",
      );
      faults["hidden in a meaning " + code] = ask(good, choice("b", "Th" + hidden + "re."));
      faults["hidden in a name " + code] = ask(good, choice("b" + hidden + "c", "There."));
    }
    for (const [fault, text] of Object.entries(faults))
      expect([fault, readAnswer(text, limits)]).toEqual([fault, { _tag: "malformed" }]);
    expect(choices.length).toBeLessThanOrEqual(limits.choices);
  },
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

it.prop(
  "A2 a plan over the limit is long, counted in bytes with the longest prepared pick",
  { wide: Schema.Boolean, over: Schema.Boolean, size: upTo(40, 1), lead: upTo(3_000) },
  ({ wide, over, size: length, lead }) => {
    const one = wide ? "ü" : "u";
    const size = (text: string) => Buffer.byteLength(text);
    const start = "# Plan\n" + (wide ? "" : "é");
    const room = limits.bytes - size(start);
    const fill = (left: number) => one.repeat(Math.floor(left / size(one)) + (over ? 1 : 0));
    const plain = start + fill(room);
    // Words before the first marker do not count.
    expect(readAnswer("x".repeat(lead) + "\n" + plain, limits)._tag).toBe(over ? "long" : "plan");
    const pick = one.repeat(length);
    const asked =
      "# Question\nWhere?\n## Choice: a\nA.\n### Then\nshort\n## Choice: b\nB.\n### Then\n" +
      pick +
      pick +
      "\n" +
      start +
      fill(room - Math.max(size(pick + pick), size("short")));
    expect(readAnswer(asked, limits)._tag).toBe(over ? "long" : "question");
  },
  depth,
);

it("vector: the limits without a setting", () => {
  const plan = (bytes: number) => "# Plan\n" + "a".repeat(bytes - 7);
  expect(readAnswer(plan(80_000))._tag).toBe("plan");
  expect(readAnswer(plan(80_001))._tag).toBe("long");
  const choices = (n: number) =>
    "# Question\nWhere?\n" +
    Array.from({ length: n }, (_, i) => "## Choice: c" + i + "\nC.\n").join("") +
    "# Plan\nBoth.\n";
  expect(readAnswer(choices(5))._tag).toBe("question");
  expect(readAnswer(choices(6))._tag).toBe("malformed");
  const files = (n: number) =>
    "# Plan\nx\n" + heading + Array.from({ length: n }, (_, i) => "- f" + i + "\n").join("");
  expect(readAnswer(files(100))).toMatchObject({ files: { _tag: "listed" } });
  expect(readAnswer(files(101))).toMatchObject({ files: { _tag: "unknown", why: "many" } });
});

it.prop(
  "A6 a bad list is unknown with its reason, and the plan stays whole",
  Answer,
  (drawn) => {
    const { plan, rows, question, listed } = build(drawn);
    const first = listed[0]!.path;
    const row = rows.join("");
    const lists: readonly (readonly [string, string])[] = [
      ["missing", ""],
      ["missing", heading],
      ["missing", heading + "\n  \n"],
      ["missing", "```\n" + heading + row + "```\n"],
      ["missing", "## Files this plan relies on\n" + row],
      ["unreadable", heading + row + "and some more\n"],
      ["unreadable", heading + "These:\n" + row],
      ["unreadable", heading + "```\n" + row + "```\n"],
      ["unreadable", heading + row + "-\n"],
      ["unreadable", heading + row + "- new:\n"],
      ["unreadable", heading + row + "- `x\n"],
      ["unreadable", heading + row + "- ``\n"],
      ["unreadable", heading + "- ../up.ts\n"],
      ["unreadable", heading + "- a/../up.ts\n"],
      ["unreadable", heading + "- /etc/hosts\n"],
      ["unreadable", heading + "- docs/\n"],
      ["unreadable", heading + "- .git/config\n"],
      ["unreadable", heading + "- a/.GIT/config\n"],
      ["unreadable", heading + "- a\u202Eb.ts\n"],
      ["unreadable", heading + "- a\u200Bb.ts\n"],
      ["unreadable", heading + "- a\u0007b.ts\n"],
      ["unreadable", heading + "- " + first + "\n- `" + first + "`\n"],
      ["unreadable", heading + "- " + first + "\n- new: " + first + "\n"],
      ["many", heading + "- a\n- b\n- c\n- d\n- e\n- f\n"],
    ];
    for (const [why, list] of lists) {
      const text = plan + list;
      const files = { _tag: "unknown", why };
      expect(readAnswer(text, limits)).toEqual({ _tag: "plan", text, files });
      expect(readAnswer(question + text, limits)).toMatchObject({ _tag: "question", text, files });
    }
    // The last such heading starts the list.
    const twice = plan + heading + "None yet.\n" + heading + row;
    expect(readAnswer(twice, limits)).toEqual({
      _tag: "plan",
      text: twice,
      files: { _tag: "listed", files: listed },
    });
  },
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);

it("vector: the two examples of the plan are answers", () => {
  const rest = "# Plan\n...the rest, the same for each pick...\n";
  expect(readAnswer(rest)).toEqual({
    _tag: "plan",
    text: rest,
    files: { _tag: "unknown", why: "missing" },
  });
  const question = [
    "# Question",
    "Where does Help go?",
    "",
    "## Choice: support",
    "Our own page at /support.",
    "",
    "### Then",
    "...what the plan does for this pick...",
    "",
    "## Choice: outside",
    "The chat provider's page.",
    "",
  ].join("\n");
  const list =
    "# Files this plan relies on\n\n- kalfa/os/src/PaidTurns.ts\n- new: fabrikalfa/app/src/Planning.ts\n";
  expect(readAnswer(question + "\n" + rest + "\n" + list)).toEqual({
    _tag: "question",
    question: "Where does Help go?",
    choices: [
      {
        name: "support",
        means: "Our own page at /support.",
        prepared: "...what the plan does for this pick...",
      },
      { name: "outside", means: "The chat provider's page." },
    ],
    text: rest + "\n" + list,
    files: {
      _tag: "listed",
      files: [
        { path: "kalfa/os/src/PaidTurns.ts", isNew: false },
        { path: "fabrikalfa/app/src/Planning.ts", isNew: true },
      ],
    },
  });
});

// Plants: print a fixed limit; change a marker in an example; leave out the list of files.
it.prop(
  "A7 the rules a planner is given hold two answers that can be read, and name each limit",
  { bytes: upTo(90_000, 1_000), choices: upTo(9, 2), files: upTo(400, 2), part: upTo(9_000, 100) },
  (limits) => {
    const rules = answerRules(limits);
    const examples = [...rules.matchAll(/^~~~markdown\n([\s\S]*?)^~~~$/gmu)].map(([, text]) =>
      readAnswer(text!, limits),
    );
    const files = {
      _tag: "listed",
      files: [
        { path: "src/help.ts", isNew: false },
        { path: "src/support.ts", isNew: true },
      ],
    };
    expect(examples).toMatchObject([
      { _tag: "plan", files },
      {
        _tag: "question",
        choices: [{ name: "support", prepared: expect.any(String) }, { name: "outside" }],
        files,
      },
    ]);
    expect(examples[1]).not.toHaveProperty("choices.1.prepared");
    // The longest question and the longest meaning are fixed. The others are settings.
    for (const limit of [300, 100, limits.bytes, limits.choices, limits.files])
      expect(rules.replaceAll(",", "")).toMatch(new RegExp(`\\b${limit}\\b`, "u"));
  },
  { arbitrary: { runs: runsFor({ fast: 10, full: 60 }) } },
);
