import { NodeServices } from "@effect/platform-node";
import { Setting, SettingGroup } from "@kalfa/config";
import { Preferences } from "@kalfa/fabsh/terminal";
import * as Transport from "@kalfa/transport/Settings";
import { Duration, Effect, Schema, Layer } from "effect";

import { messageBytes, mostBytes } from "./MessageSize.ts";
import { storage } from "./ProjectFile.ts";

const group = SettingGroup.make(
  "kalfa",
  ...Transport.all,
  Setting.make("fabsh.waiting", Preferences.fields.waiting.schema).pipe(
    Setting.withDefault(3),
    Setting.withDescription("How many waiting questions to show above the prompt."),
    Setting.files(["user"]),
  ),
  Setting.make("fabsh.guess", Preferences.fields.guess).pipe(
    Setting.withDefault("room"),
    Setting.withDescription("Which earlier lines may offer a faint guess."),
    Setting.files(["user"]),
  ),
  Setting.make("fabsh.place", Preferences.fields.place).pipe(
    Setting.withDefault("below"),
    Setting.withDescription("Where fabsh shows matching names."),
    Setting.files(["user"]),
  ),
  Setting.make("fabsh.open", Preferences.fields.open).pipe(
    Setting.withDefault("tab"),
    Setting.withDescription("When fabsh shows matching names."),
    Setting.files(["user"]),
  ),
  Setting.make("project.authority-life", Setting.DurationText).pipe(
    Setting.withDefault("520 weeks"),
    Setting.withDescription("How long a new project authority lasts."),
    Setting.files(["user"]),
  ),
  Setting.make("project.certificate-life", Setting.DurationText).pipe(
    Setting.withDefault("12 weeks"),
    Setting.withDescription("How long a project server certificate lasts."),
    Setting.files(["user"]),
  ),
  Setting.make("project.renew-before", Setting.DurationText).pipe(
    Setting.withDefault("1 week"),
    Setting.withDescription("How early to replace the server certificate."),
    Setting.files(["user"]),
  ),
  Setting.make("project.retry-after", Setting.DurationText).pipe(
    Setting.withDefault("1 second"),
    Setting.withDescription("How long to wait before the first reconnect."),
    Setting.files(["user"]),
  ),
  Setting.make("project.retry-limit", Setting.DurationText).pipe(
    Setting.withDefault("30 seconds"),
    Setting.withDescription("How long to wait between later reconnects."),
    Setting.files(["user"]),
  ),
  Setting.make("project.restart-after", Schema.Array(Setting.DurationText)).pipe(
    Setting.withDefault(["1 second", "10 seconds", "1 minute"]),
    Setting.withDescription("How long a start file's program waits before each new start."),
    Setting.files(["user"]),
  ),
  // The least still holds the small answers that programs and providers send.
  Setting.make(
    "project.message-bytes",
    Schema.Int.check(Schema.isBetween({ minimum: 1_000, maximum: mostBytes })),
  ).pipe(
    Setting.withDefault(messageBytes),
    Setting.withDescription("How many bytes one message may hold: 1,000 to 500,000."),
    Setting.files(["user"]),
  ),
);
const read = Schema.decodeSync(Schema.DurationFromString);
export const settings = Effect.gen(function* () {
  const values = yield* group;
  const initial = read(values.retryAfter);
  const maximum = read(values.retryLimit);
  const authority = Duration.toMillis(read(values.authorityLife));
  const leaf = Duration.toMillis(read(values.certificateLife));
  const renew = Duration.toMillis(read(values.renewBefore));
  const { ping, connectWait } = Transport.durations(values);
  if (
    renew < 1000 ||
    leaf <= renew + 1000 ||
    authority <= leaf ||
    Duration.isLessThan(maximum, initial) ||
    Duration.toMillis(initial) < 1 ||
    Duration.toMillis(ping) < 1 ||
    Duration.toMillis(connectWait) < 1
  )
    return yield* storage();
  const { guess, place, open, waiting } = values;
  return {
    preferences: { guess, place, open, waiting },
    initial,
    maximum,
    authority,
    leaf,
    renew,
    ping,
    connectWait,
    messageBytes: values.messageBytes,
    restartAfter: values.restartAfter.map((wait) => Duration.toMillis(read(wait))),
  };
}).pipe(
  Effect.provide(
    SettingGroup.layer(group, { version: "0.0.0" }).pipe(Layer.provide(NodeServices.layer)),
  ),
  Effect.mapError(storage),
);
export type HostSettings = Effect.Success<typeof settings>;
