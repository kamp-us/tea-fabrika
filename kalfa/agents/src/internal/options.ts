import { Schema } from "effect";

import type { Session } from "../values.ts";

const id = {
  id: Schema.String,
  category: Schema.optionalKey(Schema.NullOr(Schema.String)),
};
const values = Schema.Array(Schema.Struct({ value: Schema.String }));
const select = Schema.Struct({
  ...id,
  type: Schema.Literal("select"),
  currentValue: Schema.String,
  options: Schema.Union([
    values,
    Schema.Array(Schema.Struct({ group: Schema.String, options: values })),
  ]),
});

// ACP allows new option types. A known type must still pass its own schema.
const unfamiliar = Schema.Struct({
  type: Schema.String.check(Schema.makeFilter((type) => type !== "select" && type !== "boolean")),
});

const options = Schema.Array(
  Schema.Union([
    select,
    Schema.Struct({ ...id, type: Schema.Literal("boolean"), currentValue: Schema.Boolean }),
    unfamiliar,
  ]),
);

export const Restored = Schema.Struct({
  configOptions: Schema.optionalKey(Schema.NullOr(options)),
});
export const Opened = Schema.Struct({ sessionId: Schema.NonEmptyString, ...Restored.fields });
export const Changed = Schema.Struct({ configOptions: options });

const selector = (list: typeof options.Type, category: string) =>
  list.find(
    (item): item is typeof select.Type =>
      item.type === "select" && "category" in item && item.category === category,
  );

export const offers = (list: typeof options.Type) => ({
  model: selector(list, "model"),
  effort: selector(list, "thought_level"),
});

export const includes = (option: typeof select.Type, word: string) =>
  option.options.some((item) =>
    "value" in item ? item.value === word : item.options.some((entry) => entry.value === word),
  );

export const resolve = (session: Session, next: ReturnType<typeof offers>): Session => ({
  ...session,
  model: { ...session.model, resolved: next.model?.currentValue ?? null },
  effort: { ...session.effort, resolved: next.effort?.currentValue ?? null },
});
