/** A disk that outlives a process, and can kill the process at any storage call. Test code, not kernel. */
import { Effect, Layer, type Scope } from "effect";
import { KeyValueStore, KeyValueStoreError, makeStringOnly } from "effect/persistence/KeyValueStore";

export class Killed extends Error {
  override readonly name = "Killed";
}

export class Disk {
  readonly data = new Map<string, string>();
  readonly trace: Array<string> = [];
  calls = 0;
  dead = false;
  killAt: { readonly call: number; readonly when: "before" | "after" } | undefined;
  /** The storage call that answers with an error. `landed` says whether its bytes were written first. */
  failAt: { readonly call: number; readonly landed: boolean } | undefined;
  /** Runs while a `set` is in flight, after the bytes landed. */
  duringSet: Effect.Effect<void> = Effect.void;

  /** The same bytes on a second disk, to try many endings from one start. */
  copy() {
    const disk = new Disk();
    for (const [key, value] of this.data) disk.data.set(key, value);
    return disk;
  }

  /** A new process life on the same bytes. */
  revive(killAt?: Disk["killAt"]) {
    this.dead = false;
    this.killAt = killAt;
    this.failAt = undefined;
    this.calls = 0;
    this.trace.length = 0;
  }

  private call<A>(
    label: string,
    apply: () => A,
    after: Effect.Effect<void> = Effect.void,
  ): Effect.Effect<A, KeyValueStoreError> {
    return Effect.suspend(() => {
      if (this.dead) return Effect.die(new Killed("the process is dead"));
      const n = ++this.calls;
      this.trace.push(label);
      const kill = this.killAt?.call === n ? this.killAt.when : undefined;
      if (kill === "before") {
        this.dead = true;
        return Effect.die(new Killed(`before call ${n}: ${label}`));
      }
      if (this.failAt?.call === n) {
        if (this.failAt.landed) apply();
        return Effect.fail(new KeyValueStoreError({ message: `call ${n} failed`, method: label }));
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
  life<A, E>(body: Effect.Effect<A, E, KeyValueStore | Scope.Scope>, killAt?: Disk["killAt"]) {
    return Effect.suspend(() => {
      this.revive(killAt);
      return Effect.exit(Effect.provide(Effect.scoped(body), this.layer));
    });
  }
}
