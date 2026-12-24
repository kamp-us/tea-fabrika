/** A step's own view: the stored states, with the step's writes and events on top. Nothing leaves it until the step ends well. */
import { Context, Effect, Schema } from "effect";

import type * as State from "../State.ts";
import { Duplicate, Newer, Unreadable } from "./errors.ts";
import type { Said, Saved } from "./records.ts";

type Entry =
  | { readonly _tag: "value"; readonly state: State.Any; readonly value: unknown }
  | { readonly _tag: "saved"; readonly saved: Saved | undefined };

export interface Change {
  readonly name: string;
  readonly before: Saved | null;
  readonly after: Saved | null;
}

const codecs = new WeakMap<object, Schema.Codec<unknown, Schema.Json>>();
export const json = <A>(schema: State.Codec<A>): Schema.Codec<A, Schema.Json> => {
  const found = codecs.get(schema);
  if (found !== undefined) return found as Schema.Codec<A, Schema.Json>;
  const made = Schema.toCodecJson(schema) as Schema.Codec<A, Schema.Json>;
  codecs.set(schema, made as Schema.Codec<unknown, Schema.Json>);
  return made;
};

/** What a declaration stores: its version and the JSON shape of its schema. Two declarations with one shape are one state. */
const shapes = new WeakMap<object, string>();
const shape = (state: State.Any): string => {
  const found = shapes.get(state);
  if (found !== undefined) return found;
  let made = `${state.version}`;
  try {
    made += JSON.stringify(Schema.toJsonSchemaDocument(state.schema));
  } catch {
    made += "?";
  }
  shapes.set(state, made);
  return made;
};

export class Buffer extends Context.Service<Buffer, StepBuffer>()("lab/service/Buffer") {}

/** Runs against the buffer of the step around it. The public types say which code has one. */
export const inStep = <A, E, R>(f: (buffer: StepBuffer) => Effect.Effect<A, E>): Effect.Effect<A, E, R> =>
  Buffer.use((buffer) =>
    buffer.closed ? Effect.die(new Error("the step is over: its states are out of reach")) : f(buffer),
  ) as Effect.Effect<A, E, R>;

export declare namespace StepBuffer {
  export interface On {
    readonly stored: ReadonlyMap<string, Saved>;
    readonly claims: Map<string, State.Any>;
    readonly writable: boolean;
    readonly input: string | undefined;
    readonly answers: ReadonlyMap<string, Schema.Json>;
    readonly record: (input: string, key: string, value: Schema.Json) => Effect.Effect<void>;
  }
}

export class StepBuffer {
  closed = false;
  readonly writes = new Map<string, Entry>();
  readonly events: Array<Said> = [];
  private readonly fresh = new Map<string, Schema.Json>();
  private readonly on: StepBuffer.On;
  constructor(on: StepBuffer.On) {
    this.on = on;
  }


  get input(): string | undefined {
    return this.on.input;
  }

  private claim(state: State.Any): void {
    const owner = this.on.claims.get(state.name);
    if (owner === undefined) this.on.claims.set(state.name, state);
    else if (owner !== state && shape(owner) !== shape(state)) throw new Duplicate(state.name);
  }

  /** The saved form a name has now: what this step put there, else what is stored. */
  private current(name: string): Saved | undefined {
    const entry = this.writes.get(name);
    return entry === undefined || entry._tag === "value" ? this.on.stored.get(name) : entry.saved;
  }

  read<A>(state: State.State<any, A>): Effect.Effect<A> {
    return Effect.suspend(() => {
      this.claim(state);
      const entry = this.writes.get(state.name);
      if (entry?._tag === "value") return Effect.succeed(entry.value as A);
      const saved =
        this.current(state.name) ?? state.formerly.map((old) => this.current(old)).find((each) => each);
      if (saved === undefined) return Effect.sync(state.defaultValue);
      if (saved.version > state.version)
        return Effect.die(new Newer(state.name, saved.version, state.version));
      const codec = saved.version === state.version ? state.schema : state.older[saved.version];
      if (codec === undefined)
        return Effect.die(new Unreadable(state.name, saved.version, "no codec for that version"));
      return Schema.decodeUnknownEffect(json(codec))(saved.value).pipe(
        Effect.catch((error) =>
          Effect.die(new Unreadable(state.name, saved.version, String(error))),
        ),
      );
    });
  }

  private writing(): void {
    if (!this.on.writable) throw new Error("read-only code cannot write");
  }

  write<A>(state: State.State<any, A>, value: A): Effect.Effect<void> {
    return Effect.sync(() => {
      this.writing();
      this.claim(state);
      this.writes.set(state.name, { _tag: "value", state, value });
      for (const old of state.formerly)
        if (this.current(old) !== undefined) this.writes.set(old, { _tag: "saved", saved: undefined });
    });
  }

  /** A write by name, in saved form. `undefined` takes the state out of the store. */
  put(name: string, saved: Saved | undefined): Effect.Effect<void> {
    return Effect.sync(() => {
      this.writing();
      this.writes.set(name, { _tag: "saved", saved });
    });
  }

  say(said: Said): Effect.Effect<void> {
    return Effect.sync(() => {
      this.writing();
      this.events.push(said);
    });
  }

  /** What this step changed so far, in saved form. A write that leaves the stored value as it was is not a change. */
  readonly changes: Effect.Effect<ReadonlyArray<Change>> = Effect.suspend(() =>
    Effect.forEach([...this.writes], ([name, entry]) =>
      entry._tag === "saved"
        ? Effect.succeed({ name, after: entry.saved ?? null })
        : Schema.encodeEffect(json(entry.state.schema as State.Codec<unknown>))(entry.value).pipe(
            Effect.orDie,
            Effect.map((value) => ({ name, after: { version: entry.state.version as number, value } })),
          ),
    ).pipe(
      Effect.map((all) =>
        all
          .map(({ name, after }) => ({ name, before: this.on.stored.get(name) ?? null, after }))
          .filter(({ before, after }) => JSON.stringify(before) !== JSON.stringify(after)),
      ),
    ),
  );

  /** Runs `effect` once for this input and key, and records its answer. A step that runs again gets the answer back. */
  once<A, E, R>(key: string, schema: State.Codec<A>, effect: Effect.Effect<A, E, R>): Effect.Effect<A, E, R> {
    const input = this.on.input;
    if (input === undefined) return effect;
    const at = `${input}/${key}`;
    const known = this.fresh.has(at) ? this.fresh : this.on.answers.has(at) ? this.on.answers : undefined;
    if (known !== undefined) return Effect.orDie(Schema.decodeUnknownEffect(json(schema))(known.get(at)));
    return Effect.uninterruptibleMask((restore) =>
      Effect.gen({ self: this }, function* () {
        const value = yield* restore(effect);
        const encoded = yield* Effect.orDie(Schema.encodeEffect(json(schema))(value));
        yield* this.on.record(input, key, encoded);
        this.fresh.set(at, encoded);
        return value;
      }),
    );
  }
}
