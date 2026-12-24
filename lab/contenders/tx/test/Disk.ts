/** A disk that outlives a process, and can kill the process at any storage call. Test code, not kernel. */
import { Effect, Layer, type Scope } from "effect";
import { KeyValueStore, makeStringOnly } from "effect/persistence/KeyValueStore";

export class Killed extends Error {
  override readonly name = "Killed";
}

export class Disk {
  readonly data = new Map<string, string>();
  readonly trace: Array<string> = [];
  calls = 0;
  dead = false;
  killAt: { readonly call: number; readonly when: "before" | "after" } | undefined;
  /** Runs while a `set` is in flight, after the bytes landed. */
  duringSet: Effect.Effect<void> = Effect.void;

  /** A new process life on the same bytes. */
  revive() {
    this.dead = false;
    this.killAt = undefined;
    this.calls = 0;
    this.trace.length = 0;
  }

  private call<A>(label: string, apply: () => A, after: Effect.Effect<void> = Effect.void): Effect.Effect<A> {
    return Effect.suspend(() => {
      if (this.dead) return Effect.die(new Killed("the process is dead"));
      const n = ++this.calls;
      this.trace.push(label);
      const kill = this.killAt?.call === n ? this.killAt.when : undefined;
      if (kill === "before") {
        this.dead = true;
        return Effect.die(new Killed(`before call ${n}: ${label}`));
      }
      const result = apply();
      if (kill === "after") {
        this.dead = true;
        return Effect.die(new Killed(`after call ${n}: ${label}`));
      }
      return Effect.as(after, result);
    });
  }

  readonly layer: Layer.Layer<KeyValueStore> = Layer.succeed(KeyValueStore)(
    makeStringOnly({
      get: (key) => this.call(`get ${key}`, () => this.data.get(key)),
      set: (key, value) => this.call(`set ${key}`, () => void this.data.set(key, value), Effect.suspend(() => this.duringSet)),
      remove: (key) => this.call(`remove ${key}`, () => void this.data.delete(key)),
      clear: this.call("clear", () => this.data.clear()),
      size: this.call("size", () => this.data.size),
      keys: this.call("keys", () => [...this.data.keys()]),
    }),
  );

  /** One process life: everything in `body` is memory and is dropped at the end. Only the bytes stay. */
  life<A, E>(body: Effect.Effect<A, E, KeyValueStore | Scope.Scope>) {
    return Effect.suspend(() => {
      this.revive();
      return Effect.exit(Effect.provide(Effect.scoped(body), this.layer));
    });
  }
}
