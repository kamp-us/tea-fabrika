/**
 * What the laws of a list of tables share (ticket 3534, BL1 to BL3): the group, the forms a file writes its list in,
 * the generators and the oracle.
 *
 * A list of tables is written as one inline key (`items = [{ ... }]`) or as `[[k.items]]` blocks, and the blocks may
 * come after comments, or after a table that holds a plain key. The oracle writes each file's text and records the line
 * of its first header or its inline key as it writes it, never from the code under test.
 */
import { Schema } from "effect";
import { Setting, SettingGroup } from "./index.ts";
import { APP, folderOf, ROOT } from "./SettingGroup.nested.test-support.ts";

export { APP, ROOT };

/** The longest a path of `k.paths` may be. */
export const LONGEST = 8;

const Item = Schema.Struct({ name: Schema.String });

/** A list of tables whose names are all different, with a rule it declares for its refusal. */
const Distinct = Schema.Array(Item).check(
  Schema.makeFilter(
    (list: ReadonlyArray<typeof Item.Type>) => new Set(list.map((item) => item.name)).size === list.length,
    {
      message: "Expected items of different names.",
    },
  ),
);

/** What the refusal of `k.items` says it expected. */
export const EXPECTED = "Expected items of different names.";

const Path = Schema.Struct({ path: Schema.String.check(Schema.isMaxLength(LONGEST)) });

const described = Setting.withDescription("A list of tables.");

const items = Setting.make("k.items", Distinct).pipe(described, Setting.withDefault([]), Setting.joined);

const plain = Setting.make("k.plain", Schema.Array(Item)).pipe(described, Setting.withDefault([]));

const flag = Setting.make("k.flag", Schema.Int).pipe(Setting.withDescription("A number."), Setting.withDefault(0));

const paths = Setting.make("k.paths", Schema.Array(Path)).pipe(
  described,
  Setting.withDefault([]),
  // A nested file's folder is written before each path, so a long folder makes a path too long.
  Setting.relative((list, folder) => list.map((each) => ({ path: `${folder}${each.path}` }))),
);

/** The group of the laws: a joined list of tables, one that is not joined, a plain key beside them, and a relative list. */
export const group = SettingGroup.make(APP, items, plain, flag, paths);

// ---------------------------------------------------------------------------------------------
// The draw
// ---------------------------------------------------------------------------------------------

const Folder = Schema.String.check(Schema.isPattern(/^[a-z]{3,6}$/u));

const distinct = Schema.makeFilter((folders: ReadonlyArray<string>) => new Set(folders).size === folders.length);

/** The forms a file writes its list in: (i) inline, (b) blocks, (c) blocks after comments, (t) blocks after a table with a plain key. */
export const Form = Schema.Literals(["inline", "blocks", "comments", "table"]);

export type Form = typeof Form.Type;

/** What one file holds: whether it holds the lists, how it writes them, how many comment lines lead, how many items, and whether `k.plain` is there too. */
const File = Schema.Struct({
  held: Schema.Boolean,
  form: Form,
  lead: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  count: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  plain: Schema.Boolean,
});

type File = typeof File.Type;

/** One to three folders below the root, four files drawn, and the file whose list repeats a name of the root's. */
export const Draw = Schema.Struct({
  folders: Schema.Array(Folder).check(Schema.isMinLength(1), Schema.isMaxLength(3), distinct),
  files: Schema.Array(File).check(Schema.isMinLength(4), Schema.isMaxLength(4)),
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 2 })),
});

export type Draw = typeof Draw.Type;

/** A file of a draw, ready to write: where it is, and its settings. */
export interface Placed {
  readonly path: string;
  /** The name a person reads it as. */
  readonly name: string;
  readonly text: string;
  /** Whether the file holds `k.plain` too. */
  readonly plain: boolean;
  /** The line each list starts on: its first header or its inline key. */
  readonly lines: Readonly<Record<"items" | "plain", number>>;
}

const nameOf = (folders: ReadonlyArray<string>, index: number): string =>
  [...folders.slice(0, index), `.${APP}/${APP}.toml`].join("/");

const names = (rank: number, key: string, count: number, extra: ReadonlyArray<string>): ReadonlyArray<string> => [
  ...Array.from({ length: count }, (_, n) => `r${rank}${key}${n}`),
  ...extra,
];

/** A file's text and the first line of each list, written together so the lines are not read back from the code. */
const render = (file: File, rank: number, extra: ReadonlyArray<string>) => {
  const lists = [
    { key: "items" as const, names: names(rank, "i", file.count, extra) },
    ...(file.plain ? [{ key: "plain" as const, names: names(rank, "p", file.count, []) }] : []),
  ];

  const rows: Array<string> = [];
  const lines: Record<"items" | "plain", number> = { items: 0, plain: 0 };

  if (file.form === "comments") {
    for (let n = 0; n < file.lead; n++) {
      rows.push(n % 2 === 0 ? "# A comment line." : "");
    }

    rows.push("# The last comment.");
  }

  if (file.form === "inline") {
    rows.push("[k]");

    for (const list of lists) {
      rows.push(`${list.key} = [${list.names.map((name) => `{ name = "${name}" }`).join(", ")}]`);
      lines[list.key] = rows.length;
    }
  } else {
    if (file.form === "table") {
      rows.push("[k]", "flag = 1", "");
    }

    for (const list of lists) {
      list.names.forEach((name, n) => {
        rows.push(`[[k.${list.key}]]`);

        if (n === 0) {
          lines[list.key] = rows.length;
        }

        rows.push(`name = "${name}"`, "");
      });
    }
  }

  return { text: `${rows.join("\n")}\n`, lines };
};

/** The files a draw holds, root first: the root and the file `at` always hold a list, and with `clash` the file `at` repeats the root's first name. */
export const filesOf = (draw: Draw, clash = true): ReadonlyArray<Placed> => {
  const later = 1 + (draw.at % draw.folders.length);

  return Array.from({ length: draw.folders.length + 1 }, (_, rank) => ({ rank, file: draw.files[rank] })).flatMap(
    ({ rank, file }) => {
      if (file === undefined || !(file.held || rank === 0 || rank === later)) {
        return [];
      }

      const written = render(file, rank, clash && rank === later ? [`r0i0`] : []);

      return [
        {
          path: `${folderOf(draw.folders, rank)}/.${APP}/${APP}.toml`,
          name: nameOf(draw.folders, rank),
          text: written.text,
          plain: file.plain,
          lines: written.lines,
        },
      ];
    },
  );
};

/** The files of a draw as a disk keeps them, by path. */
export const diskOf = (placed: ReadonlyArray<Placed>): Record<string, string> =>
  Object.fromEntries(placed.map((file) => [file.path, file.text]));

/** The folder the program ran in: the last of the chain. */
export const hereOf = (draw: { readonly folders: ReadonlyArray<string> }): string =>
  folderOf(draw.folders, draw.folders.length);

// ---------------------------------------------------------------------------------------------
// The rebase draw (r): a nested file whose blocks hold a path that is short alone and too long counted from its folder
// ---------------------------------------------------------------------------------------------

/** A nested file that holds `k.paths` as blocks, after some comments: its depth, the lead, and how long its path is. */
export const Long = Schema.Struct({
  folders: Schema.Array(Folder).check(Schema.isMinLength(1), Schema.isMaxLength(3), distinct),
  form: Schema.Literals(["blocks", "comments", "table"]),
  lead: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 3 })),
  length: Schema.Int.check(Schema.isBetween({ minimum: 5, maximum: LONGEST })),
});

export type Long = typeof Long.Type;

/** The nested file of a `Long` draw as a disk keeps it, and the line its first block starts on. The folders are 3 to 6 letters each, so the folder before the path is at least 4 characters. */
export const longOf = (draw: Long) => {
  const rows: Array<string> = [];

  if (draw.form === "comments") {
    for (let n = 0; n < draw.lead; n++) {
      rows.push("# A comment line.");
    }
  }

  if (draw.form === "table") {
    rows.push("[k]", "flag = 1", "");
  }

  rows.push("[[k.paths]]");

  const line = rows.length;

  rows.push(`path = "${"x".repeat(draw.length)}"`, "");

  const depth = draw.folders.length;

  return {
    path: `${folderOf(draw.folders, depth)}/.${APP}/${APP}.toml`,
    name: nameOf(draw.folders, depth),
    text: `${rows.join("\n")}\n`,
    line,
  };
};
