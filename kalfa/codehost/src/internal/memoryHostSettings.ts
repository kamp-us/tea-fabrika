import { Deferred, Effect, HashMap, Option, Result, Schema } from "effect";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { HostRefused, SettingRefused } from "../Errors.ts";
import { HostSettings, Patch } from "../HostSettings.ts";
import type { RepositoryPath } from "../RepositoryPath.ts";
import { writerOf } from "./write.ts";

interface HeldSettings {
  readonly hostSettings: HashMap.HashMap<RepositoryPath, HostSettings>;
  readonly hostSettingsRefusal: Option.Option<HostRefused>;
}

export const seedSettings = <H extends HeldSettings>(host: H, repository: RepositoryPath, value: HostSettings): H => ({
  ...host,
  hostSettings: HashMap.set(host.hostSettings, repository, Object.freeze(new HostSettings(value))),
});

const applySettings = <H extends HeldSettings, E>(
  cell: SubscriptionRef.SubscriptionRef<H>,
  repository: RepositoryPath,
  patch: Patch,
  refused: (original: HostRefused) => E,
): Effect.Effect<HostSettings, HostRefused | E> =>
  SubscriptionRef.modify(cell, (host): [Result.Result<HostSettings, HostRefused | E>, H] => {
    const held = HashMap.get(host.hostSettings, repository);
    if (Option.isNone(held)) return [Result.fail(new HostRefused({ reason: "missing" })), host];
    const refusal = host.hostSettingsRefusal;
    if (Option.isSome(refusal)) return [Result.fail(refused(refusal.value)), host];
    if (held.value.differences(patch).length === 0) return [Result.succeed(held.value), host];

    const value = Object.freeze(new HostSettings({ ...held.value, ...patch }));
    return [Result.succeed(value), { ...host, hostSettings: HashMap.set(host.hostSettings, repository, value) }];
  }).pipe(Effect.flatMap(Effect.fromResult));

export const settingsWriter = <H extends HeldSettings>(cell: SubscriptionRef.SubscriptionRef<H>) =>
  writerOf("putHostSettings", ({ repository, patch }) =>
    applySettings(cell, repository, patch, () => new SettingRefused({})),
  );

const decodePatch = Schema.decodeUnknownSync(Patch);

export const putSettings =
  <H extends HeldSettings, R>(cell: Effect.Effect<SubscriptionRef.SubscriptionRef<H>, never, R>) =>
  (repository: RepositoryPath, supplied: Patch): Effect.Effect<HostSettings, HostRefused, R> => {
    const patch = decodePatch(supplied);
    const put = Effect.flatMap(cell, (held) => applySettings(held, repository, patch, (refusal) => refusal));

    return Effect.gen(function* () {
      const answer = yield* Deferred.make<HostSettings, HostRefused>();
      yield* Effect.uninterruptibleMask((restore) =>
        Effect.withSpan(Effect.asVoid(Deferred.into(restore(put), answer)), "codehost.putHostSettings", {
          attributes: { "kalfa.codehost.repository": repository },
        }),
      );
      return yield* Deferred.await(answer);
    });
  };
