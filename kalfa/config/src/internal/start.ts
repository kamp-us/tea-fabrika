/**
 * The start of a setting group, in the order the protocol fixes: the repo configuration is read, its minimum version is checked, both files are checked whole, and only then is each value resolved by precedence with its origin kept. A group with a live setting then goes on following its files, in the layer's scope.
 */
import { ConfigProvider, Effect, Option, Ref, Schema, type Stream, SubscriptionRef } from "effect";
import * as Arr from "effect/Array";

import type { Origin } from "../Sources.ts";
import type { Reader } from "./check.ts";
import { follow } from "./follow.ts";
import type { Format } from "./format.ts";
import { reading } from "./live.ts";
import { field } from "./names.ts";
import { repoPlaces, shown, userPlace } from "./place.ts";
import { type Held, readRepo, readUser, type Settled, type Setup, settle } from "./read.ts";
import { debounce } from "./window.ts";

/** What a start leaves: each value under its field, and the origins as they are now, each under its setting name. */
export interface Resolved {
  readonly values: Readonly<Record<string, unknown>>;
  readonly origins: Effect.Effect<Readonly<Record<string, Origin>>>;
  /** Every resolved list as taken: the one now, then one each time a change is taken. */
  readonly taken: Stream.Stream<ReadonlyArray<Settled>>;
}

/** What a process reads from a resolved list: each value under its field, a live setting as a `Live`, and the reference of each live setting by name. The quiet window is the package's own setting, so the values hold only what the program declared. */
export const running = Effect.fnUntraced(function* (settled: ReadonlyArray<Settled>) {
  const values: Record<string, unknown> = {};
  const lives = new Map<string, SubscriptionRef.SubscriptionRef<unknown>>();

  for (const { setting, value } of settled) {
    if (setting === debounce) {
      continue;
    }

    if (setting.live) {
      const made = yield* reading(value);
      values[field(setting.name)] = made.live;
      lives.set(setting.name, made.ref);
    } else {
      values[field(setting.name)] = value;
    }
  }

  return { values: Object.freeze(values), lives };
});

/** How a read of a group goes: the running app's version, the folder of the repo configuration, the folder the program ran in and the flags given. */
interface Options {
  readonly version: string;
  readonly repo?: string;
  readonly here?: string;
  readonly flags?: Readonly<Record<string, Option.Option<string> | undefined>>;
}

/**
 * The start's own steps, which a command that only reads shares so the two cannot drift: finds both files, reads the repo configuration, checks its minimum version, checks both files whole and resolves every setting. Fails with the first fault, ending `closing`.
 */
export const load = Effect.fnUntraced(function* (
  group: Reader,
  format: Format,
  options: Options,
  closing: string,
) {
  const { app } = group;
  const provider = yield* ConfigProvider.ConfigProvider;
  const user = yield* userPlace(app, format, provider, closing);
  const repoFolder = options.repo ?? ".";
  const repo = yield* repoPlaces(app, format, repoFolder, options.here ?? repoFolder);

  const setup: Setup = {
    group,
    format,
    provider,
    flags: options.flags ?? {},
    places: { repo, user },
    names: { repo: shown(app, format).repo, user: user.name },
    version: options.version,
    closing,
  };

  const taken = { repo: yield* readRepo(setup), user: yield* readUser(setup) };
  const held: Held = { ...taken, settled: yield* settle(setup, taken.repo, taken.user) };

  return { setup, held };
});

/**
 * Starts a group: reads and checks both files, then resolves every setting, and fails with the first fault. A group with a live setting goes on watching its files, in the layer's scope.
 */
export const start = Effect.fnUntraced(function* (group: Reader, format: Format, options: Options) {
  const { setup, held } = yield* load(group, format, options, `${group.app} did not start.`);

  const { values, lives } = yield* running(held.settled);
  const started = new Map(
    held.settled.map(({ setting, origin }) => [setting.name, Object.freeze(origin)]),
  );
  const origins = yield* Ref.make(Object.freeze(Object.fromEntries(started)));
  const taking = yield* SubscriptionRef.make(held.settled);
  const window = Arr.findFirst(held.settled, ({ setting }) => setting === debounce);

  if (Option.isSome(window)) {
    // The window was checked when the file was read, so it decodes.
    const length = yield* Schema.decodeUnknownEffect(Schema.DurationFromString)(
      window.value.value,
    ).pipe(Effect.orDie);

    yield* follow(setup, { lives, origins, started, taken: taking }, held, length);
  }

  const resolved: Resolved = {
    values,
    origins: Ref.get(origins),
    taken: SubscriptionRef.changes(taking),
  };

  return resolved;
});
