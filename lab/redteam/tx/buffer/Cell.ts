/** The prototype's `Cell`, on a plain draft map in place of `TxRef` and the journal of `Effect.tx`. */
import { Effect, Schema } from "effect";
import { Current, type Slot, type Step } from "./internal.ts";

const TypeId = "~kalfa/Cell";

export interface ReadOnly<out A> {
  readonly [TypeId]: { readonly _A: (_: never) => A };
  readonly name: string;
}

export interface Cell<in out A> extends ReadOnly<A> {
  readonly schema: Schema.Codec<A, any>;
  readonly initial: A;
  readonly from: ReadonlyArray<Source<A>>;
  readonly writable: true;
}

export interface Source<A> {
  readonly cell: Cell<any>;
  readonly migrate: (old: any) => A;
}

export const make = <A, I>(
  name: string,
  options: { readonly schema: Schema.Codec<A, I>; readonly initial: A; readonly from?: ReadonlyArray<Source<A>> },
): Cell<A> => ({
  [TypeId]: { _A: (_) => _ },
  name,
  schema: options.schema,
  initial: options.initial,
  from: options.from ?? [],
  writable: true,
});

export const source = <B, A>(cell: Cell<B>, migrate: (old: B) => A): Source<A> => ({ cell, migrate });

export const at = <A>(self: Cell<A>, key: string): Cell<A> => ({
  ...self,
  name: `${self.name}/${key}`,
  from: self.from.map((each) => ({ ...each, cell: at(each.cell, key) })),
});

export const readonly = <A>(self: Cell<A>): ReadOnly<A> => self;

/** Runs `f` on the current step. A fiber that outlived its step gets a defect here, and writes nothing. */
export const inStep = <A>(f: (step: Step) => A): Effect.Effect<A, never, Current> =>
  Effect.map(Effect.service(Current), (step) => {
    if (!step.open) throw new Error("This step is over. Start a new one with `transact`.");
    return f(step);
  });

const slotOf = (step: Step, name: string): Slot | undefined => step.draft.get(name) ?? step.memory.slots.get(name);

const write = (step: Step, cell: Cell<any>, value: unknown) =>
  step.draft.set(cell.name, {
    json: Schema.encodeUnknownSync(Schema.toCodecJson(cell.schema))(value) as Schema.Json,
    schema: cell.schema,
    value,
  });

const read = (step: Step, cell: Cell<any>): unknown => {
  const known = step.memory.schemas.get(cell.name);
  if (known !== undefined && known !== cell.schema) {
    throw new Error(`Two cells with different schemas are both named "${cell.name}"`);
  }
  step.memory.schemas.set(cell.name, cell.schema);
  const slot = slotOf(step, cell.name);
  if (slot?.json !== undefined) {
    if (slot.schema === cell.schema) return slot.value;
    const value = Schema.decodeUnknownSync(Schema.toCodecJson(cell.schema))(slot.json);
    // Keep the decoded form beside the bytes it came from, wherever those are.
    (step.draft.has(cell.name) ? step.draft : step.memory.slots).set(cell.name, { json: slot.json, schema: cell.schema, value });
    return value;
  }
  for (const { cell: old, migrate } of cell.from) {
    if (slotOf(step, old.name)?.json === undefined) continue;
    const moved = migrate(read(step, old));
    write(step, cell, moved);
    step.draft.set(old.name, { json: undefined });
    return moved;
  }
  return cell.initial;
};

export const get = <A>(self: ReadOnly<A>): Effect.Effect<A, never, Current> => inStep((step) => read(step, self as Cell<A>) as A);

export const modify = <A, B>(self: Cell<A>, f: (current: A) => [B, A]): Effect.Effect<B, never, Current> =>
  inStep((step) => {
    const [result, next] = f(read(step, self) as A);
    write(step, self, next);
    return result;
  });

export const update = <A>(self: Cell<A>, f: (current: A) => A): Effect.Effect<void, never, Current> =>
  modify(self, (current) => [undefined, f(current)]);

export const set = <A>(self: Cell<A>, value: A): Effect.Effect<void, never, Current> => update(self, () => value);

export interface Change {
  readonly name: string;
  readonly before: Schema.Json | undefined;
  readonly after: Schema.Json | undefined;
}

export const changes: Effect.Effect<ReadonlyArray<Change>, never, Current> = inStep((step) =>
  [...step.draft].map(([name, slot]) => ({ name, before: step.memory.slots.get(name)?.json, after: slot.json })),
);

export const restore = (name: string, value: Schema.Json | undefined): Effect.Effect<void, never, Current> =>
  inStep((step) => void step.draft.set(name, { json: value }));

/** What `Effect.tx` has no counterpart for: a part of a step that leaves nothing behind when it fails. */
export const attempt = <A, E, R>(part: Effect.Effect<A, E, R>): Effect.Effect<A, E, R | Current> =>
  Effect.flatMap(
    inStep((step) => ({ step, draft: new Map(step.draft), said: step.said })),
    ({ step, draft, said }) => Effect.onError(part, () => Effect.sync(() => void Object.assign(step, { draft, said }))),
  );
