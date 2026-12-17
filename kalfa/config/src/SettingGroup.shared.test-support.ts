/**
 * What the laws of a configuration file that several packages share (ticket 2057, SH1 to SH6) hold in common: the draw, the two groups A and B of one app, the shared text with each owner's lines marked, the runners that start a group, edit a text or run the command on it, and the follower's rig.
 *
 * `SharedDraw` is an Effect Schema, so it has its own Arbitrary. A shared text is built from rows, and each row has an owner: A, B, or both (a header both packages need, a comment, a blank line). The twin of a text for one group is the same text with the other group's rows replaced by blank lines, so every line number holds. A row that no package owns (a mistyped key) is blank in both twins.
 *
 * Every expected value is written here from what the draw wrote into the text, never from the code under test.
 */
import { expect } from "@effect/vitest";
import {
  ConfigProvider,
  type Context,
  Effect,
  Exit,
  FileSystem,
  Layer,
  Logger,
  Path,
  Predicate,
  References,
  Schema,
  Scope,
  Stream,
  Tracer,
} from "effect";
import * as Digest from "effect/crypto/Digest";
import { TestClock } from "effect/testing";

import { Setting, SettingGroup } from "./index.ts";
import * as MemoryFiles from "./MemoryFiles.test-support.ts";
import { Reach } from "./SettingGroup.edit.test-support.ts";
import { Origin } from "./Sources.ts";

export { Reach };

export const ROOT = "/work";

const HOME = "/people/one";

const VERSION = "1.2.3";

/** What a setting holds when no source sets it. */
export const DEFAULT = 18787;

// ---------------------------------------------------------------------------------------------
// The draw
// ---------------------------------------------------------------------------------------------

const clean = Schema.makeFilter(
  (text: string) =>
    !["person", "instance", "config", "watch", "debounce", "home", "version", "constructor"].some(
      (word) => text.includes(word),
    ),
);

const Word = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{3,7}$/u), clean);

const Count = Schema.Int.check(
  Schema.isBetween({ minimum: 1000, maximum: 60000 }),
  Schema.makeFilter((n) => n !== DEFAULT),
);

const Pick = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 999 }));

/** A secret-looking word, with a character that changes in JSON and in a URL. */
const Hidden = Schema.String.check(
  Schema.isPattern(/^sk-([A-Za-z0-9]{6,12})["/ +\\&][A-Za-z0-9]{3}$/u),
);

/** Words: ten tables, then the keys. */
const WORDS = 28;

/** One edit from a name: its last letter swapped for another. */
const oneEdit = (name: string): string => `${name.slice(0, -1)}${name.endsWith("q") ? "z" : "q"}`;

/** Two edits from a name: two letters deleted. */
const twoEdits = (name: string): string => `${name.slice(0, 1)}${name.slice(3)}`;

/** A key no name is near. */
export const FAR = "q".repeat(24);

export const SharedDraw = Schema.Struct({
  app: Word,
  words: Schema.Array(Word).check(Schema.isMinLength(WORDS), Schema.isMaxLength(WORDS)),
  numbers: Schema.Array(Count).check(Schema.isMinLength(8), Schema.isMaxLength(12)),
  picks: Schema.Array(Pick).check(Schema.isMinLength(12), Schema.isMaxLength(16)),
  secret: Hidden,
}).check(
  Schema.makeFilter((draw) => {
    const words = new Set(draw.words);
    const typed = [oneEdit(draw.words[10] ?? ""), twoEdits(draw.words[10] ?? "")];

    // The words are all different, and a mistyped key is a word of nobody's.
    return words.size === WORDS && !words.has(draw.app) && typed.every((key) => !words.has(key));
  }),
);

export type SharedDraw = typeof SharedDraw.Type;

const word = (draw: SharedDraw, n: number): string => draw.words[n] ?? `w${n}`;

export const number = (draw: SharedDraw, n: number): number =>
  draw.numbers[n % draw.numbers.length] ?? 4100;

const pick = (draw: SharedDraw, n: number): number => draw.picks[n % draw.picks.length] ?? 0;

// ---------------------------------------------------------------------------------------------
// The two groups
// ---------------------------------------------------------------------------------------------

const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }));

/** A value with a member of its own, which may be left out, so a member it does not name is the fault. */
const Member = Schema.Struct({ m: Schema.optionalKey(Port) });

const Items = Schema.Array(Schema.Struct({ n: Port }));

type Kind = "port" | "struct" | "items" | "text";

/** One setting of A or B as the law knows it. */
interface Spec {
  readonly name: string;
  readonly kind: Kind;
  readonly files: Setting.Files;
  readonly live?: boolean;
  readonly fileOnly?: boolean;
  /** A setting nothing but a variable or a file sets. */
  readonly required?: boolean;
}

/** The value each kind holds when nothing sets it. */
const DEFAULTS: Readonly<Record<Kind, unknown>> = {
  port: DEFAULT,
  struct: { m: 1 },
  items: [],
  text: "unset",
};

const BOTH = ["repo", "user"] as const;

/** The names of the two groups, from the draw's words: A's settings and B's. Tables are words 0 to 9, keys are the rest. */
export const layout = (draw: SharedDraw) => {
  const t = (n: number) => word(draw, n);
  const k = (n: number) => word(draw, 10 + n);

  return {
    /** The shared table: A and B both have keys in it. */
    t0: t(0),
    /** A's. */
    a: {
      shared: { name: `${t(0)}.${k(0)}`, kind: "port", files: BOTH },
      shared2: { name: `${t(0)}.${k(1)}`, kind: "port", files: BOTH },
      deep: { name: `${t(1)}.${t(2)}.${k(2)}`, kind: "port", files: BOTH },
      struct: { name: `${t(3)}.${k(3)}`, kind: "struct", files: BOTH },
      need: { name: `${t(4)}.${k(4)}`, kind: "port", files: BOTH, required: true },
      fileOnly: { name: `${t(5)}.${k(5)}`, kind: "port", files: BOTH, fileOnly: true },
      repoOnly: { name: `${t(6)}.${k(6)}`, kind: "port", files: ["repo"] },
      userOnly: { name: `${t(6)}.${k(7)}`, kind: "port", files: ["user"] },
      /** The one text setting of A: a TOML date at its key is a fault (class (s)), where a number setting would refuse a date either way. */
      text: { name: `${t(4)}.${k(17)}`, kind: "text", files: BOTH },
      /** Only the follower's laws give A this one. */
      live: { name: `${t(0)}.${k(8)}`, kind: "port", files: BOTH, live: true },
    },
    /** B's. */
    b: {
      shared: { name: `${t(0)}.${k(9)}`, kind: "port", files: BOTH },
      shared2: { name: `${t(0)}.${k(10)}`, kind: "port", files: BOTH },
      deep: { name: `${t(1)}.${t(2)}.${k(11)}`, kind: "port", files: BOTH },
      up: { name: `${t(1)}.${k(12)}`, kind: "port", files: BOTH },
      live: { name: `${t(7)}.${k(13)}`, kind: "port", files: BOTH, live: true },
      items: { name: `${t(8)}.${k(14)}`, kind: "items", files: BOTH },
      text: { name: `${t(9)}.${k(15)}`, kind: "text", files: BOTH },
      ctorTop: { name: `constructor.${k(16)}`, kind: "port", files: BOTH },
      ctorIn: { name: `${t(0)}.constructor`, kind: "port", files: BOTH },
    },
  } as const satisfies {
    readonly t0: string;
    readonly a: Record<string, Spec>;
    readonly b: Record<string, Spec>;
  };
};

/** The marks of a spec on a setting: the files that may set it, file-only and live. */
const marked = (spec: Spec, made: Setting.Setting<string, any>): Setting.Any => {
  const scoped = made.pipe(Setting.files(spec.files));
  const locked = spec.fileOnly === true ? scoped.pipe(Setting.fileOnly) : scoped;

  return spec.live === true ? locked.pipe(Setting.live) : locked;
};

/** A setting with a default unless it is required. */
const withValue = <S extends Setting.Setting<string, any, false, false>>(
  spec: Spec,
  made: S,
  value: Setting.Type<S>,
): S => (spec.required === true ? made : made.pipe(Setting.withDefault(value)));

const declare = (spec: Spec): Setting.Any => {
  const described = Setting.withDescription("A generated setting.");

  switch (spec.kind) {
    case "port":
      return marked(spec, withValue(spec, Setting.make(spec.name, Port).pipe(described), DEFAULT));
    case "struct":
      return marked(
        spec,
        withValue(spec, Setting.make(spec.name, Member).pipe(described), { m: 1 }),
      );
    case "items":
      return marked(spec, withValue(spec, Setting.make(spec.name, Items).pipe(described), []));
    case "text":
      return marked(
        spec,
        withValue(spec, Setting.make(spec.name, Schema.String).pipe(described), "unset"),
      );
  }
};

const makeGroup = (app: string, specs: ReadonlyArray<Spec>) =>
  SettingGroup.make(app, ...specs.map((spec) => declare(spec)));

type AnyGroup = ReturnType<typeof makeGroup>;

/** The specs of A (without the live one unless asked) and of B. */
export const settingsFor = (
  draw: SharedDraw,
  side: "A" | "B",
  live = false,
): ReadonlyArray<Spec> => {
  const names = layout(draw);

  if (side === "B") {
    return Object.values(names.b);
  }

  const { live: liveOne, ...rest } = names.a;

  return live ? [...Object.values(rest), liveOne] : Object.values(rest);
};

/** The two groups. A has no live setting unless asked: B has one, so B reads the quiet window and A does not. */
export const groupsFor = (draw: SharedDraw, live = false) => ({
  a: makeGroup(draw.app, settingsFor(draw, "A", live)),
  b: makeGroup(draw.app, settingsFor(draw, "B")),
});

/** The field a setting's value has: the last word of its name. */
export const fieldFor = (name: string): string =>
  (name.split(".").at(-1) ?? name).replace(/-([a-z0-9])/gu, (_, letter: string) =>
    letter.toUpperCase(),
  );

/** The environment variable that sets a setting. */
export const variable = (app: string, name: string): string =>
  [
    app.toUpperCase(),
    ...name.split(".").map((part) => part.replace(/-/gu, "_").toUpperCase()),
  ].join("_");

/** The setting names a file may hold, for the nearest guess of the command: the window is B's, so it is there. */
export const namesIn = (draw: SharedDraw, file: "repo" | "user"): ReadonlyArray<string> => [
  ...[...settingsFor(draw, "A"), ...settingsFor(draw, "B")]
    .filter((spec) => spec.files.includes(file))
    .map((spec) => spec.name),
  "config.watch.debounce",
];

// ---------------------------------------------------------------------------------------------
// A shared text: rows with owners
// ---------------------------------------------------------------------------------------------

type Owner = "A" | "B" | "shared" | "none";

interface Row {
  readonly owner: Owner;
  readonly text: string;
  /** The setting whose key this row holds, or a mark for a row of no setting. */
  readonly key?: string;
}

/**
 * A text under construction. Comment and blank lines are drawn between rows from the seeds, and belong to both twins.
 */
class Text {
  readonly #rows: Array<Row> = [];
  readonly #draw: SharedDraw;
  #n: number;

  constructor(draw: SharedDraw, seed = 0) {
    this.#draw = draw;
    this.#n = seed;
  }

  /** Adds one row, after the comment or blank lines the seeds draw. */
  put(owner: Owner, text: string, key?: string): this {
    const gap = pick(this.#draw, this.#n++) % 3;

    if (gap === 1) {
      this.#rows.push({ owner: "shared", text: `# note ${this.#n}` });
    }

    if (gap === 2) {
      this.#rows.push({ owner: "shared", text: "" });
    }

    this.#rows.push({ owner, text, ...(key === undefined ? {} : { key }) });

    return this;
  }

  /** The whole text, every row, ending in one line break. */
  get text(): string {
    return `${this.#rows.map((row) => row.text).join("\n")}\n`;
  }

  /** The text as one group sees it when the other's rows are blank: same lines, same numbers. */
  twin(side: "A" | "B"): string {
    return `${this.#rows.map((row) => (row.owner === side || row.owner === "shared" ? row.text : "")).join("\n")}\n`;
  }

  /** The line a key is on, from 1. */
  lineAt(key: string): number {
    const at = this.#rows.findIndex((row) => row.key === key);

    expect(at, `the text holds ${key}`).toBeGreaterThanOrEqual(0);

    return at + 1;
  }
}

const toml = (value: unknown): string => JSON.stringify(value);

/** One text, with every setting it writes. */
export interface Doc {
  readonly text: Text;
  /** The value each setting the text writes holds, by name. */
  readonly wrote: Readonly<Record<string, unknown>>;
}

/** How B's top-level table of class (a) is written. */
type Form = "header" | "inline" | "array";

export const FORMS: ReadonlyArray<Form> = ["header", "inline", "array"];

/** The classes of B's keys among A's, which a text holds. */
export type Class = "a" | "b" | "c" | "d" | "e";

export const CLASSES: ReadonlyArray<Class> = ["a", "b", "c", "d", "e"];

interface Options {
  /** The classes the text holds: every one unless this names fewer. A's own keys are always there. */
  readonly only?: ReadonlyArray<Class>;
  /** How B's top-level table `items` is written, for class (a). */
  readonly form?: Form;
  /** Rows of nobody's, put at the end of the shared table. */
  readonly strays?: ReadonlyArray<{ readonly key: string; readonly text: string }>;
  /** B's text setting's value, for the law that hides one. */
  readonly secret?: string;
  /** Rows written before the first table, at the top of the file. */
  readonly top?: ReadonlyArray<Row>;
  /** Rows written after the last table, in a table of their own. */
  readonly tail?: ReadonlyArray<Row>;
  /** Whether A's own keys are in the text. */
  readonly withA?: boolean;
  /** A's settings, by name, left out of the text. */
  readonly without?: ReadonlyArray<string>;
  /** A's live setting is in the shared table too, for the follower's laws. */
  readonly live?: boolean;
}

/**
 * The shared text: A's keys, and B's keys of each class asked for. (a) B's top-level tables, written as a header, as an array of tables or inline. (b) B's keys in the table A shares, before, between and after A's. (c) B's key beside A's nested table, two levels down, and one level up. (d) B's `constructor`, at the top and inside the shared table. (e) the quiet window, which B has a live setting for and A has not.
 */
export const shared = (draw: SharedDraw, options: Options = {}): Doc => {
  const names = layout(draw);
  const text = new Text(draw);
  const wrote: Record<string, unknown> = {};
  const has = (id: Class) => (options.only ?? CLASSES).includes(id);
  const withA = options.withA !== false;
  const form = options.form ?? "header";
  const { a, b } = names;

  const write = (owner: "A" | "B", spec: Spec, at: number) => {
    if (owner === "A" && options.without?.includes(spec.name) === true) {
      return;
    }

    const value = number(draw, at);
    wrote[spec.name] = value;
    text.put(owner, `${spec.name.split(".").at(-1) ?? spec.name} = ${value}`, spec.name);
  };

  const items = [{ n: number(draw, 5) }, { n: number(draw, 6) }];

  // The rows written before the first table: a top-level table written inline is one, and so is a fault at the top.
  for (const row of options.top ?? []) {
    text.put(row.owner, row.text, row.key);
  }

  if (has("a") && form === "inline") {
    wrote[b.items.name] = items;

    text.put(
      "B",
      `${word(draw, 8)} = { ${word(draw, 24)} = [ ${items.map((item) => `{ n = ${item.n} }`).join(", ")} ] }`,
      b.items.name,
    );
  }

  if (has("d")) {
    text.put("B", "[constructor]");
    write("B", b.ctorTop, 7);
  }

  if (has("b") || has("d") || withA) {
    text.put("shared", `[${names.t0}]`);
  }

  if (has("b")) {
    write("B", b.shared, 0);
  }

  if (withA) {
    write("A", a.shared, 1);
  }

  if (has("d")) {
    wrote[b.ctorIn.name] = number(draw, 8);
    text.put("B", `constructor = ${number(draw, 8)}`, b.ctorIn.name);
  }

  if (withA) {
    write("A", a.shared2, 2);

    if (options.live === true) {
      write("A", a.live, 12);
    }
  }

  if (has("b")) {
    write("B", b.shared2, 3);
  }

  for (const stray of options.strays ?? []) {
    text.put("none", stray.text, stray.key);
  }

  if (has("c")) {
    text.put("B", `[${word(draw, 1)}]`);
    write("B", b.up, 4);
  }

  if (has("c") || withA) {
    text.put("shared", `[${word(draw, 1)}.${word(draw, 2)}]`);
  }

  if (withA) {
    write("A", a.deep, 9);
  }

  if (has("c")) {
    write("B", b.deep, 10);
  }

  if (has("a")) {
    text.put("B", `[${word(draw, 7)}]`);
    write("B", b.live, 11);
    text.put("B", `[${word(draw, 9)}]`);
    wrote[b.text.name] = options.secret ?? "from the file";
    text.put("B", `${word(draw, 25)} = ${toml(options.secret ?? "from the file")}`, b.text.name);

    if (form === "header") {
      wrote[b.items.name] = items;
      text.put("B", `[${word(draw, 8)}]`);

      text.put(
        "B",
        `${word(draw, 24)} = [ ${items.map((item) => `{ n = ${item.n} }`).join(", ")} ]`,
        b.items.name,
      );
    }

    if (form === "array") {
      wrote[b.items.name] = items;

      for (const [n, item] of items.entries()) {
        text.put("B", `[[${word(draw, 8)}.${word(draw, 24)}]]`, n === 0 ? b.items.name : undefined);
        text.put("B", `n = ${item.n}`);
      }
    }
  }

  if (has("e")) {
    text.put("B", "[config.watch]");
    wrote[WINDOW_NAME] = "40 millis";
    text.put("B", 'debounce = "40 millis"', WINDOW_NAME);
  }

  for (const row of options.tail ?? []) {
    text.put(row.owner, row.text, row.key);
  }

  return { text, wrote };
};

/** The quiet window's name. */
export const WINDOW_NAME = "config.watch.debounce";

/**
 * The shared table written as dotted keys at the top of the file, with no header of its own: B's key and A's key. A table with no header line is one that only its keys name, so an edit that takes A's last key out must leave B's.
 */
const dotted = (draw: SharedDraw): Doc => {
  const { a, b } = layout(draw);
  const text = new Text(draw, 3);
  const wrote: Record<string, unknown> = {};

  for (const [owner, spec, at] of [
    ["B", b.shared, 0],
    ["A", a.shared, 1],
  ] as const) {
    wrote[spec.name] = number(draw, at);
    text.put(owner, `${spec.name} = ${number(draw, at)}`, spec.name);
  }

  return { text, wrote };
};

/** The three classes of edit SH4 and SH4b hold: each with its text, the setting it edits and the moves it makes. */
export const editScenes = (draw: SharedDraw) => {
  const { a: an } = layout(draw);

  return [
    // (m) an edit of A's key in a table that also holds B's keys.
    { id: "m", doc: shared(draw, { only: ["b"] }), name: an.shared.name, moves: ["set", "remove"] },
    // (n) a set of A's key that the file lacks, into a table that holds only B's keys.
    {
      id: "n",
      doc: shared(draw, { only: ["c"], without: [an.deep.name] }),
      name: an.deep.name,
      moves: ["set", "remove"],
    },
    // (o) a remove of A's last key from a table B's keys share, the table named by its keys alone.
    { id: "o", doc: dotted(draw), name: an.shared.name, moves: ["remove"] },
  ] as const;
};

/** A row of nobody's, the text of a key one edit from B's `shared` name, in the shared table. */
export const typo = (
  draw: SharedDraw,
  edits: 1 | 2,
): { readonly key: string; readonly name: string } => {
  const key = (edits === 1 ? oneEdit : twoEdits)(fieldFor(layout(draw).b.shared.name));

  return { key, name: `${layout(draw).t0}.${key}` };
};

// ---------------------------------------------------------------------------------------------
// The "Did you mean" of the command (SH3b)
// ---------------------------------------------------------------------------------------------

/** The classes of the hint law: the nearest name is another file's only, the other file's name is nearer than a bound, nothing own is near, and two own names are near. */
export type Hinted = "leak" | "bound" | "far" | "order";

export const HINTED: ReadonlyArray<Hinted> = ["leak", "bound", "far", "order"];

/** One text with a key nobody owns, the groups the command joins, and the hint the key's message must end in. */
interface HintScene {
  readonly id: Hinted;
  readonly label: string;
  readonly groups: ReadonlyArray<AnyGroup>;
  readonly text: string;
  /** The line of the key, from 1. */
  readonly line: number;
  /** The key as the message names it: its table, a dot, and the key. */
  readonly typed: string;
  /** The one name the message may suggest, or none when no name the file may set is within two edits. */
  readonly hint: string | undefined;
}

/**
 * The scenes of the hint law for one file. Each draws a table `h` and a word `w`, and types a key made of `w` and some `z`s in `h`. A name made of `w` and fewer `z`s is as many edits from the key as it has letters fewer, so the nearest name is known from how the names are written, and the law never asks the code under test. A name scoped to the other file alone is nearer than every name the file may set (leak, bound, far); two names the file may set are declared in each order, in one group and in two (order).
 */
export const hintScenes = (draw: SharedDraw, file: File): ReadonlyArray<HintScene> => {
  const table = word(draw, 20);
  const stem = word(draw, 21);
  const other: File = file === "repo" ? "user" : "repo";
  const pad = pick(draw, 12) % 3;
  const name = (key: string) => `${table}.${key}`;
  const group = (specs: ReadonlyArray<Spec>) => makeGroup(draw.app, specs);
  const spec = (key: string, files: Setting.Files): Spec => ({
    name: name(key),
    kind: "port",
    files,
  });

  const scene = (
    id: Hinted,
    label: string,
    groups: ReadonlyArray<AnyGroup>,
    key: string,
    hint: string | undefined,
  ): HintScene => ({
    id,
    label,
    groups,
    text: `${"# note\n".repeat(pad)}[${table}]\n${key} = ${number(draw, 14)}\n`,
    line: pad + 2,
    typed: name(key),
    hint,
  });

  const near = spec(`${stem}z`, [other]);

  // The names the file may set: scoped to the file alone, and to both files.
  const owns = (key: string): ReadonlyArray<readonly [string, Spec]> => [
    [`${file} only`, spec(key, [file])],
    ["both files", spec(key, BOTH)],
  ];

  // The other file's name and the file's own, in one group and in two.
  const shapes = (
    mine: Spec,
    theirs: Spec,
  ): ReadonlyArray<readonly [string, ReadonlyArray<AnyGroup>]> => [
    ["one group", [group([mine, theirs])]],
    ["two groups", [group([mine]), group([theirs])]],
    ["two groups, the other first", [group([theirs]), group([mine])]],
  ];

  return [
    // The typed key is two edits from the file's own `w` and one from the other file's `wz`: the message names the farther, which the file may set.
    ...owns(stem).flatMap(([scope, mine]) =>
      shapes(mine, near).map(([shape, groups]) =>
        scene("leak", `${scope}, ${shape}`, groups, `${stem}zz`, name(stem)),
      ),
    ),
    // Three edits from the file's own, two from the other file's: nothing the file may set is near, so no name is suggested.
    ...owns(stem).flatMap(([scope, mine]) =>
      shapes(mine, near).map(([shape, groups]) =>
        scene("bound", `${scope}, ${shape}`, groups, `${stem}zzz`, undefined),
      ),
    ),
    // The file's own name is far from the typed key `wzy`, the other file's `wz` is one edit away: no name is suggested.
    ...owns(FAR).flatMap(([scope, mine]) =>
      shapes(mine, near).map(([shape, groups]) =>
        scene("far", `${scope}, ${shape}`, groups, `${stem}zy`, undefined),
      ),
    ),
    // Two names the file may set, `w` two edits from the key and `wz` one: the nearer is named whichever is declared first.
    ...(
      [
        ["short first, one group", [group([spec(stem, BOTH), spec(`${stem}z`, BOTH)])]],
        ["long first, one group", [group([spec(`${stem}z`, BOTH), spec(stem, BOTH)])]],
        ["short first, two groups", [group([spec(stem, BOTH)]), group([spec(`${stem}z`, BOTH)])]],
        ["long first, two groups", [group([spec(`${stem}z`, BOTH)]), group([spec(stem, BOTH)])]],
      ] as const
    ).map(([shape, groups]) => scene("order", shape, groups, `${stem}zz`, name(`${stem}z`))),
  ];
};

/** What each field of a group holds after a start on a text that wrote `wrote`, a variable giving `env`: written, else from the variable, else the default. */
export const expectedValues = (
  specs: ReadonlyArray<Spec>,
  wrote: Readonly<Record<string, unknown>>,
  env: Readonly<Record<string, number>>,
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    specs.map(
      (spec) =>
        [fieldFor(spec.name), wrote[spec.name] ?? env[spec.name] ?? DEFAULTS[spec.kind]] as const,
    ),
  );

/** Where each setting's value came from: the line of its key, a variable, or the default. An array of tables has no line the law holds. */
export const expectedOrigins = (
  draw: SharedDraw,
  specs: ReadonlyArray<Spec>,
  built: Doc,
  file: File,
  env: Readonly<Record<string, number>>,
  window: boolean,
): Readonly<Record<string, unknown>> =>
  Object.fromEntries(
    [...specs.map((spec) => spec.name), ...(window ? [WINDOW_NAME] : [])].map((name) => {
      const spec = specs.find((one) => one.name === name);

      if (built.wrote[name] !== undefined) {
        return [
          name,
          spec?.kind === "items"
            ? expect.objectContaining({ file: places(draw.app)[file].name })
            : inFile(places(draw.app)[file].name, built.text.lineAt(name)),
        ] as const;
      }

      return [
        name,
        env[name] === undefined
          ? Origin.cases.default.make({})
          : Origin.cases.env.make({ name: variable(draw.app, name) }),
      ] as const;
    }),
  );

// ---------------------------------------------------------------------------------------------
// Where the files are and what a start leaves
// ---------------------------------------------------------------------------------------------

export type File = "repo" | "user";

export const FILES: ReadonlyArray<File> = ["repo", "user"];

export const places = (app: string) => ({
  repo: {
    dir: `${ROOT}/.${app}`,
    path: `${ROOT}/.${app}/${app}.toml`,
    name: `.${app}/${app}.toml`,
  },
  user: {
    dir: `${HOME}/.${app}`,
    path: `${HOME}/.${app}/${app}.toml`,
    name: `~/.${app}/${app}.toml`,
  },
});

type Texts = Readonly<Partial<Record<File, string>>>;

interface Scene {
  readonly texts?: Texts;
  readonly env?: Readonly<Record<string, string>>;
}

interface Line {
  readonly raw: string;
  readonly level: string;
  readonly message: string;
}

/** The environment of a scene: the home folder, and a variable for each given. */
export const environment = (vars: Readonly<Record<string, string>> = {}) => ({ HOME, ...vars });

/** The environment that sets A's required setting, and each of A's settings by number. */
export const needed = (draw: SharedDraw): Readonly<Record<string, string>> =>
  environment({ [variable(draw.app, layout(draw).a.need.name)]: String(number(draw, 11)) });

/** What A's required setting holds in `needed`. */
export const NEEDED = (draw: SharedDraw): Readonly<Record<string, number>> => ({
  [layout(draw).a.need.name]: number(draw, 11),
});

/**
 * Starts a group on the texts of a scene and keeps it running, in a scope the caller ends. The result is the exit of the start and, when it started, what a program reads.
 */
const boot = Effect.fnUntraced(function* (group: AnyGroup, scene: Scene = {}) {
  const site = places(group.app);
  const logs: Array<Line> = [];
  const spans: Array<Tracer.NativeSpan> = [];

  const files = Object.fromEntries(
    FILES.flatMap((file) =>
      scene.texts?.[file] === undefined ? [] : [[site[file].path, scene.texts[file]] as const],
    ),
  );

  const disk = yield* MemoryFiles.live({
    files,
    folders: [ROOT, HOME, site.repo.dir, site.user.dir],
  });

  const tracer = Tracer.make({
    span: (options) => {
      const span = new Tracer.NativeSpan(options);
      spans.push(span);

      return span;
    },
  });

  const logger = Logger.map(Logger.formatStructured, (entry) => {
    logs.push({
      raw: JSON.stringify(entry),
      level: String(entry.level),
      message: String(entry.message),
    });
  });

  const scope = yield* Scope.make();
  const system = Layer.merge(Layer.succeed(FileSystem.FileSystem)(disk.fileSystem), Path.layer);
  const layer = SettingGroup.layer(group, { version: VERSION, repo: ROOT }).pipe(
    Layer.provideMerge(system),
  );

  const built = yield* Layer.buildWithScope(layer, scope).pipe(
    Effect.provide(Logger.layer([logger])),
    Effect.provideService(References.MinimumLogLevel, "All"),
    Effect.provideService(Tracer.Tracer, tracer),
    Effect.provide(
      ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...(scene.env ?? environment()) } })),
    ),
    Effect.exit,
  );

  return { built, disk, scope, logs, spans };
});

/** What a group's layer gives: the group, and the file system and the path service it was built on. */
type Built = Context.Context<
  SettingGroup.Identifier<AnyGroup["app"], AnyGroup["settings"]> | FileSystem.FileSystem | Path.Path
>;

/** Whether a field is a live setting's reading, an Effect to yield. */
const isReading = (field: unknown): field is Effect.Effect<unknown> => Effect.isEffect(field);

/** What a program reads from a started group: each field's value (a live one read now), and each origin. */
const readValues = Effect.fnUntraced(function* (group: AnyGroup, context: Built) {
  const values: Readonly<Record<string, unknown>> = yield* Effect.provideContext(group, context);
  const origins: Readonly<Record<string, unknown>> = yield* Effect.provideContext(
    SettingGroup.origins(group),
    context,
  );
  const now: Record<string, unknown> = {};

  for (const [name, value] of Object.entries(values)) {
    now[name] = isReading(value) ? yield* value : value;
  }

  return { values: now, origins };
});

/** What a start left: the one error as data, or the values and origins. */
export interface Started {
  readonly started: boolean;
  readonly reason: string;
  readonly place: unknown;
  readonly message: string;
  /** Every text the failure can print. */
  readonly printed: string;
  readonly values: Readonly<Record<string, unknown>>;
  readonly origins: Readonly<Record<string, unknown>>;
  /** The first snapshot, as JSON text. */
  readonly snapshot: string;
  readonly logs: ReadonlyArray<Line>;
  readonly spans: ReadonlyArray<Tracer.NativeSpan>;
}

/** Starts a group once, reads what it left and ends it. */
export const startOn = Effect.fnUntraced(function* (
  group: AnyGroup,
  scene: Scene,
): Effect.fn.Return<Started> {
  const { built, scope, logs, spans } = yield* boot(group, scene);

  if (Exit.isFailure(built)) {
    yield* Scope.close(scope, Exit.void);

    const reasons = built.cause.reasons;
    const errors = reasons.flatMap((reason) => (reason._tag === "Fail" ? [reason.error] : []));
    const error = errors[0];

    // One start, one error: never two, and never a defect beside it.
    expect(reasons, "one error and no defect").toHaveLength(1);
    expect(error).toBeInstanceOf(SettingGroup.SettingsError);

    return Schema.is(SettingGroup.SettingsError)(error)
      ? ({
          started: false,
          reason: error.reason,
          place: error.place,
          message: error.message,
          printed: [
            String(built.cause),
            error.message,
            String(error.cause),
            String(error),
            JSON.stringify(error),
          ].join("\n"),
          values: {},
          origins: {},
          snapshot: "",
          logs,
          spans,
        } satisfies Started)
      : expect.fail("the start failed with something that is not a SettingsError");
  }

  const context = built.value;
  const { values, origins } = yield* readValues(group, context);

  const first = yield* SettingGroup.snapshots(group).pipe(
    Stream.take(1),
    Stream.runCollect,
    Effect.provideContext(context),
    Effect.provide(Digest.layerWebCrypto),
  );

  yield* Scope.close(scope, Exit.void);

  return {
    started: true,
    reason: "started",
    place: undefined,
    message: "",
    printed: "",
    values,
    origins,
    snapshot: JSON.stringify(first),
    logs,
    spans,
  } satisfies Started;
});

/** Whether a line is a warning or worse. */
export const loud = (line: Line): boolean =>
  ["warn", "error", "fatal"].includes(line.level.toLowerCase());

/** The origin a value from a file has. */
const inFile = (file: string, line: number) => Origin.cases.file.make({ file, line });

/** The forms a secret takes in text: raw, JSON-escaped and URL-encoded. */
export const forms = (secret: string): ReadonlyArray<string> => [
  secret,
  JSON.stringify(secret).slice(1, -1),
  encodeURIComponent(secret),
];

// ---------------------------------------------------------------------------------------------
// The follower's rig
// ---------------------------------------------------------------------------------------------

/** The scheduler turns the follower may take between an event reaching it and its timer being set. */
const TURNS = 10;

const turns = Effect.forEach(Array.from({ length: TURNS }), () => Effect.yieldNow, {
  discard: true,
  concurrency: 1,
});

/** The quiet window of a group that sets none, in milliseconds. */
const WINDOW = 100;

/** Lets every event the disk has given reach the layer's fiber, which then waits out its window on the clock. */
const settle = (disk: MemoryFiles.LiveDisk) =>
  Effect.gen(function* () {
    for (let left = 1000; left > 0 && (yield* disk.owed) > 0; left--) {
      yield* Effect.yieldNow;
    }

    yield* turns;
  });

/** One real millisecond, where a snapshot's digest settles on the platform's crypto: the scheduler's turns and the test clock do not reach it. */
const later = (done: () => void): void => {
  setTimeout(done, 1);
};

const real = Effect.callback<void>((resume) => {
  later(() => resume(Effect.void));
});

/** Real milliseconds a late item is given to appear before a law says none came. */
const LULL = 12;

/** A short real wait: a snapshot's digest settles on the platform's crypto, so a law that says "no new snapshot" must give a late one the time to come, which the scheduler's turns and the test clock do not. */
export const lull = Effect.forEach(Array.from({ length: LULL }), () => real, {
  discard: true,
  concurrency: 1,
});

/** Real milliseconds until `done` holds, or until they run out, so a late digest cannot fail a law and a missing item still does. */
export const until = (done: () => boolean) =>
  Effect.gen(function* () {
    for (let left = 5000; left > 0 && !done(); left--) {
      yield* real;
    }
  });

/** Settles, moves the clock past the window, and lets the layer read, resolve and publish. */
export const flush = (disk: MemoryFiles.LiveDisk) =>
  settle(disk).pipe(Effect.andThen(TestClock.adjust(WINDOW)), Effect.andThen(turns));

/** Whether a value is a live field's `changes`: a Stream that cannot fail and needs nothing. */
const isChanges = (value: unknown): value is Stream.Stream<unknown> => Stream.isStream(value);

/** Starts a group and collects its live field's `changes` and its snapshots as they come. Fails the law when the start fails. */
export const bootRunning = Effect.fnUntraced(function* (
  group: AnyGroup,
  scene: Scene,
  liveField: string,
) {
  const booted = yield* boot(group, scene);

  if (Exit.isFailure(booted.built)) {
    return yield* Effect.die(new Error(`the group did not start: ${String(booted.built.cause)}`));
  }

  const context = booted.built.value;
  const values: Readonly<Record<string, unknown>> = yield* Effect.provideContext(group, context);
  const reading = values[liveField];
  const changes: Array<unknown> = [];
  const snapshots: Array<string> = [];
  const stream = Predicate.hasProperty(reading, "changes") ? reading.changes : undefined;

  expect(isChanges(stream), "a live field has `changes`").toBe(true);

  if (isChanges(stream)) {
    yield* Stream.runForEach(stream, (value) => Effect.sync(() => void changes.push(value))).pipe(
      Effect.forkIn(booted.scope),
    );
  }

  yield* SettingGroup.snapshots(group).pipe(
    Stream.runForEach((snapshot) =>
      Effect.sync(() => void snapshots.push(JSON.stringify(snapshot))),
    ),
    Effect.provideContext(context),
    Effect.provide(Digest.layerWebCrypto),
    Effect.forkIn(booted.scope),
  );

  yield* until(() => changes.length > 0 && snapshots.length > 0);

  return { ...booted, context, group, changes, snapshots };
});

type Running = Effect.Success<ReturnType<typeof bootRunning>>;

/** The root `config.update` spans a running group has ended. */
export const updates = (running: Running) =>
  running.spans.filter((span) => span.name === "config.update");

// ---------------------------------------------------------------------------------------------
// A's own faults, with B's keys around them (SH2)
// ---------------------------------------------------------------------------------------------

type FaultId = "f" | "g" | "h" | "i" | "j" | "k" | "l" | "s";

export const FAULTS: ReadonlyArray<FaultId> = ["f", "g", "h", "i", "j", "k", "l", "s"];

/** A fault of A's, and what a start must say of it. */
interface Faulty {
  /** The text of each file that has one. */
  readonly docs: Readonly<Partial<Record<File, Doc>>>;
  readonly reason: "invalid" | "scope" | "missing";
  /** The file the fault is in, and the mark of its row: no row for a setting nothing sets or a variable. */
  readonly at?: { readonly file: File; readonly key: string };
  /** Whether the environment sets A's required setting, and a variable names A's file-only setting. */
  readonly need: boolean;
  readonly named: boolean;
  /** Variables the environment holds besides, as a stronger source that hides the fault from the read. */
  readonly vars?: Readonly<Record<string, string>>;
}

const rowsFor = (rows: ReadonlyArray<readonly [string, string?]>): ReadonlyArray<Row> =>
  rows.map(([text, key]) => ({ owner: "A", text, ...(key === undefined ? {} : { key }) }));

const two = (n: number): string => String(n).padStart(2, "0");

/** Each form of a TOML date, drawn from the numbers of the draw: a local date, a local time, a local and an offset date and time. */
export const dateForms = (draw: SharedDraw): ReadonlyArray<string> => {
  const day = `${1000 + pick(draw, 6)}-${two(1 + (pick(draw, 7) % 12))}-${two(1 + (pick(draw, 8) % 28))}`;
  const time = `${two(pick(draw, 9) % 24)}:${two(pick(draw, 10) % 60)}:${two(pick(draw, 11) % 60)}`;

  return [day, time, `${day}T${time}`, `${day}T${time}Z`, `${day} ${time}+02:00`];
};

/** The plain values (class (g)) a file may write where a table of settings belongs: a number, a string, a boolean, a float, an array, and each form of a TOML date, drawn from the numbers of the draw. */
export const plains = (draw: SharedDraw): ReadonlyArray<string> => [
  String(number(draw, 4)),
  JSON.stringify(word(draw, 26)),
  pick(draw, 4) % 2 === 0 ? "true" : "false",
  `${pick(draw, 5)}.5`,
  `[ ${number(draw, 5)} ]`,
  ...dateForms(draw),
];

/** One fault of class (f) to (j), or A's required setting nothing sets (k), or a variable that names a file-only setting (l), or a date at A's text setting's key (s), in the file given, with B's keys of classes (a) to (d) around it. Class (g) writes `value` where A's table belongs: one of `plains`. Class (s) writes `value` at the text setting's key: one of `dateForms`. */
export const faulty = (draw: SharedDraw, id: FaultId, file: File, value = "1"): Faulty => {
  const { a } = layout(draw);
  const form = FORMS[pick(draw, 3) % FORMS.length] ?? "header";
  const around = { only: ["a", "b", "c", "d"], form } as const;
  const key = (spec: Spec) => spec.name.split(".").at(-1) ?? spec.name;
  const table = (spec: Spec) => spec.name.split(".").slice(0, -1).join(".");
  const plain = shared(draw, around);

  switch (id) {
    case "f": {
      // The repo file sets the setting well, so a read never decodes the user file's bad value.
      const good = shared(draw, {
        ...around,
        tail: rowsFor([[`[${table(a.fileOnly)}]`], [`${key(a.fileOnly)} = ${number(draw, 4)}`]]),
      });

      const bad = shared(draw, {
        ...around,
        tail: rowsFor([[`[${table(a.fileOnly)}]`], [`${key(a.fileOnly)} = 0`, "#f"]]),
      });

      return {
        docs: { repo: good, user: bad },
        reason: "invalid",
        at: { file: "user", key: "#f" },
        need: true,
        named: false,
      };
    }

    case "g":
      // A plain value place A's table belongs.
      return {
        docs: {
          [file]: shared(draw, {
            ...around,
            top: rowsFor([[`${table(a.struct)} = ${value}`, "#g"]]),
          }),
        },
        reason: "invalid",
        at: { file, key: "#g" },
        need: true,
        named: false,
      };

    case "h":
      // A member A's setting's value does not name.
      return {
        docs: {
          [file]: shared(draw, {
            ...around,
            tail: rowsFor([
              [`[${table(a.struct)}]`],
              [`${key(a.struct)} = { m = 5, ${word(draw, 27)} = 1 }`, "#h"],
            ]),
          }),
        },
        reason: "invalid",
        at: { file, key: "#h" },
        need: true,
        named: false,
      };

    case "i": {
      // A's setting set in the file its scope leaves out.
      const out = file === "user" ? a.repoOnly : a.userOnly;

      return {
        docs: {
          [file]: shared(draw, {
            ...around,
            tail: rowsFor([[`[${table(out)}]`], [`${key(out)} = ${number(draw, 4)}`, "#i"]]),
          }),
        },
        reason: "scope",
        at: { file, key: "#i" },
        need: true,
        named: false,
      };
    }

    case "j":
      return {
        docs: {
          user: shared(draw, {
            ...around,
            top: rowsFor([[`${draw.app}-version = "1.0.0"`, "#j"]]),
          }),
        },
        reason: "scope",
        at: { file: "user", key: "#j" },
        need: true,
        named: false,
      };

    case "s":
      // A date at the key of A's text setting: the setting's schema is text, and a date is not. A variable sets the
      // setting well and is read before either file, so the read never decodes the date: only the check of the file can
      // refuse it, and a date written as text there would start.
      return {
        docs: {
          [file]: shared(draw, {
            ...around,
            tail: rowsFor([[`[${table(a.text)}]`], [`${key(a.text)} = ${value}`, "#s"]]),
          }),
        },
        reason: "invalid",
        at: { file, key: "#s" },
        need: true,
        named: false,
        vars: { [variable(draw.app, a.text.name)]: "from the environment" },
      };

    case "k":
      return { docs: { [file]: plain }, reason: "missing", need: false, named: false };

    case "l":
      return { docs: { [file]: plain }, reason: "scope", need: true, named: true };
  }
};

// ---------------------------------------------------------------------------------------------
// Edits (SH4)
// ---------------------------------------------------------------------------------------------

/** The text with every line that names the key `word` taken out. */
export const without = (text: string, word: string): string =>
  text
    .split("\n")
    .filter((line) => !new RegExp(`^\\s*(?:[A-Za-z0-9_-]+\\.)*${word}\\s*=`, "u").test(line))
    .join("\n");

/** The text with the line that names the key `word` left empty. */
export const blanked = (text: string, word: string): string =>
  text
    .split("\n")
    .map((line) =>
      new RegExp(`^\\s*(?:[A-Za-z0-9_-]+\\.)*${word}\\s*=`, "u").test(line) ? "" : line,
    )
    .join("\n");

/** The line a key is on, from 1, or none. */
export const lineIn = (text: string, word: string): number | undefined => {
  const at = text
    .split("\n")
    .findIndex((line) => new RegExp(`^\\s*(?:[A-Za-z0-9_-]+\\.)*${word}\\s*=`, "u").test(line));

  return at < 0 ? undefined : at + 1;
};

export type Move = { readonly kind: "set"; readonly value: number } | { readonly kind: "remove" };

/** The new text of an edit in memory, as `SettingGroup.edit` answers it. */
export const edited = (group: AnyGroup, text: string, file: File, name: string, move: Move) => {
  const setting = group.settings.find((one) => one.name === name);

  if (setting === undefined) {
    return Effect.die(new Error(`${name} is no setting of the group`));
  }

  const editor = SettingGroup.edit(group, text, file);

  return move.kind === "set" ? editor.set(setting, move.value) : editor.remove(setting);
};

/** What a call on a disk in memory left of the file, or the one error it failed with. */
export const onDisk = Effect.fnUntraced(function* (
  group: AnyGroup,
  text: string,
  file: File,
  name: string,
  move: Move,
) {
  const setting = group.settings.find((one) => one.name === name);

  if (setting === undefined) {
    return yield* Effect.die(new Error(`${name} is no setting of the group`));
  }

  const path = places(group.app)[file].path;
  const disk = MemoryFiles.writable({ files: { [path]: text }, folders: [ROOT, HOME] });

  const call =
    move.kind === "set"
      ? SettingGroup.set(group, setting, move.value, file, { repo: ROOT })
      : SettingGroup.remove(group, setting, file, { repo: ROOT });

  const exit = yield* Effect.exit(call).pipe(
    Effect.provide(
      Layer.mergeAll(
        Layer.succeed(FileSystem.FileSystem)(disk.fileSystem),
        Path.layer,
        ConfigProvider.layer(ConfigProvider.fromEnv({ env: { ...environment() } })),
      ),
    ),
  );

  const files = yield* disk.files;

  return { exit, text: files[path] };
});
