/**
 * The generated groups of the live settings' laws (ticket 1841): the names, the kinds of value and the shape of a group whose first setting is live. Shared by SettingGroup.live.test.ts and Cli.flags.live.test.ts, so the window's flag law (V18) draws the same groups as the rest.
 */
import { Schema } from "effect";

import { Setting, SettingGroup } from "./index.ts";

export const Port = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65535 }));

export const DEFAULT = 18787;

// ---------------------------------------------------------------------------------------------
// Generated names. A generated word never holds `config`, `watch` or `debounce`, the words of the setting the package adds,
// nor `person` and `instance`, which a message may say only of what a program declared.
// ---------------------------------------------------------------------------------------------

const clean = Schema.makeFilter(
  (text: string) =>
    !["person", "instance", "config", "watch", "debounce", "home"].some((word) =>
      text.includes(word),
    ),
);

export const Word = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9]{3,7}$/u), clean);

export const Table = Schema.String.check(Schema.isPattern(/^[a-z]{1,6}(-[a-z]{1,4})?$/u), clean);

const Key = Schema.String.check(Schema.isPattern(/^[a-z]{2,6}(-[a-z]{1,4})?$/u), clean);

const Kind = Schema.Literals(["number", "table", "array"]);

export type Kind = typeof Kind.Type;

/** One declared setting of a generated group: where it sits, what its value looks like and whether it is live. */
export interface Spec {
  /** The table a setting sits in, or none for a one-word name. */
  readonly table: string | undefined;
  readonly key: string;
  readonly kind: Kind;
  readonly live: boolean;
  /** Whether it is file-only, and whether `fileOnly` comes before `live` in its pipe or after it (ticket 1842). */
  readonly fileOnly?: "before live" | "after live";
}

export const Slot = Schema.Struct({ table: Table, key: Key, kind: Kind, live: Schema.Boolean });

export const named = (spec: Pick<Spec, "table" | "key">) =>
  spec.table === undefined ? spec.key : `${spec.table}.${spec.key}`;

/** The field a value has: the last word of the name, hyphens joined. */
export const field = (spec: Pick<Spec, "key">) =>
  spec.key.replace(/-([a-z0-9])/gu, (_, letter: string) => letter.toUpperCase());

/** The field of a setting, from the name a person writes. */
export const fieldOfName = (name: string) => field({ key: name.split(".").at(-1) ?? name });

export const variable = (app: string, spec: Pick<Spec, "table" | "key">) =>
  [app.toUpperCase(), ...named(spec).split(".")]
    .map((word) => word.replace(/-/gu, "_").toUpperCase())
    .join("_");

/** Whether a group of these names can be read together: no two share a table, a field or a variable. */
export const apart = (specs: ReadonlyArray<Spec>) =>
  new Set(specs.map((spec) => spec.table ?? spec.key)).size === specs.length &&
  new Set(specs.map(field)).size === specs.length &&
  new Set(specs.map((spec) => variable("a", spec))).size === specs.length;

export const Shape = Schema.Struct({
  app: Word,
  first: Slot,
  rest: Schema.Array(Slot).check(Schema.isMaxLength(2)),
}).check(Schema.makeFilter((shape) => apart([shape.first, ...shape.rest])));

/** A generated group's settings: the first is live, so every group watches. */
export const specsFrom = (shape: typeof Shape.Type): ReadonlyArray<Spec> => [
  { ...shape.first, live: true },
  ...shape.rest,
];

const Pairing = Schema.Struct({
  a: Schema.optionalKey(Schema.Int),
  b: Schema.optionalKey(Schema.Int),
});

/** The marks of a spec on a setting: live, file-only, or both in the order the spec says. */
const marked = (spec: Spec, made: Setting.Setting<string, any>): Setting.Any => {
  if (spec.fileOnly === undefined) {
    return spec.live ? Setting.live(made) : made;
  }

  if (!spec.live) {
    return Setting.fileOnly(made);
  }

  return spec.fileOnly === "before live"
    ? Setting.live(Setting.fileOnly(made))
    : Setting.fileOnly(Setting.live(made));
};

export const declare = (spec: Spec): Setting.Any => {
  const described = Setting.withDescription("A generated setting.");

  if (spec.kind === "number") {
    return marked(
      spec,
      Setting.make(named(spec), Port).pipe(described, Setting.withDefault(DEFAULT)),
    );
  }

  if (spec.kind === "table") {
    return marked(
      spec,
      Setting.make(named(spec), Pairing).pipe(described, Setting.withDefault({ a: 90 })),
    );
  }

  return marked(
    spec,
    Setting.make(named(spec), Schema.Array(Schema.Int)).pipe(described, Setting.withDefault([70])),
  );
};

export const makeGroup = (app: string, settings: ReadonlyArray<Setting.Any>) =>
  SettingGroup.make(app, ...settings);

export type Group = ReturnType<typeof makeGroup>;

export const groupFrom = (app: string, specs: ReadonlyArray<Spec>) =>
  makeGroup(
    app,
    specs.map((spec) => declare(spec)),
  );
