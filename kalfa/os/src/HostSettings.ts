import { NodeServices } from "@effect/platform-node";
import { Setting, SettingGroup } from "@kalfa/config";
import { Preferences } from "@kalfa/fabsh/terminal";
import { Presence } from "@kalfa/identity";
import * as Transport from "@kalfa/transport/Settings";
import { Duration, Effect, Schema, Layer } from "effect";

import { messageBytes, mostBytes } from "./MessageSize.ts";
import { storage } from "./ProjectFile.ts";
import { recoverAfter } from "./Restart.ts";

const group = SettingGroup.make(
  "kalfa",
  ...Transport.all,
  Setting.make("fabsh.waiting", Preferences.fields.waiting.schema).pipe(
    Setting.withDefault(3),
    Setting.withDescription(
      "How many waiting questions to show above the prompt, and how many starts with no answer yet.",
    ),
    Setting.files(["user"]),
  ),
  Setting.make("fabsh.sent-after", Setting.DurationText).pipe(
    Setting.withDefault("1 second"),
    Setting.withDescription("How long a start may go unanswered before the prompt says so."),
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
    Setting.withDefault("104 weeks"),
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
  Setting.make("project.recover-after", Schema.Array(Setting.DurationText)).pipe(
    Setting.withDefault([...recoverAfter]),
    Setting.withDescription("How long a stopped room waits before it starts again."),
    Setting.files(["user"]),
  ),
  Setting.make("approval.address", Schema.String).pipe(
    Setting.withDefault(""),
    Setting.withDescription(
      "The https address of the approval page. Empty: the name and port the project listens on.",
    ),
    Setting.files(["user"]),
  ),
  Setting.make("approval.wait", Setting.DurationText).pipe(
    Setting.withDefault("5 minutes"),
    Setting.withDescription("How long an approval page waits for an answer."),
    Setting.files(["user"]),
  ),
  Setting.make("approval.grace", Setting.DurationText).pipe(
    Setting.withDefault("15 seconds"),
    Setting.withDescription("How long a closed approval page may take to come back."),
    Setting.files(["user"]),
  ),
  Setting.make(
    "approval.body-bytes",
    Schema.Int.check(Schema.isBetween({ minimum: 4_096, maximum: 1_048_576 })),
  ).pipe(
    Setting.withDefault(65_536),
    Setting.withDescription("How many bytes an approval page may post: 4,096 to 1,048,576."),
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
/**
 * The page's address, or nothing for a host with no page. A browser signs an address in one spelling, so it is written
 * here in that one. A passkey belongs to a name, so an address of numbers can't have a page.
 */
export const policyOf = (address: string): Presence.Policy | undefined => {
  if (address === "") return undefined;
  const { origin, hostname, href } = new URL(address);
  if (!origin.startsWith("https://") || href !== origin + "/" || /^[\d.]+$|^\[/u.test(hostname))
    throw new TypeError("a page's address is https, a name and a port");
  return Schema.decodeUnknownSync(Presence.Policy)({ origin, rpId: hostname });
};
const read = Schema.decodeSync(Schema.DurationFromString);
export const settings = Effect.gen(function* () {
  const values = yield* group;
  const initial = read(values.retryAfter);
  const maximum = read(values.retryLimit);
  const authority = Duration.toMillis(read(values.authorityLife));
  const leaf = Duration.toMillis(read(values.certificateLife));
  const renew = Duration.toMillis(read(values.renewBefore));
  const wait = read(values.wait);
  const grace = read(values.grace);
  const sentAfter = Duration.toMillis(read(values.sentAfter));
  const policy = yield* Effect.try({ try: () => policyOf(values.address), catch: storage });
  const { ping, connectWait } = Transport.durations(values);
  if (
    renew < 1000 ||
    leaf <= renew + 1000 ||
    authority <= leaf ||
    Duration.isLessThan(maximum, initial) ||
    Duration.toMillis(initial) < 1 ||
    Duration.toMillis(ping) < 1 ||
    Duration.toMillis(connectWait) < 1 ||
    sentAfter < 1 ||
    Duration.toMillis(wait) < 1 ||
    Duration.toMillis(grace) < 1
  )
    return yield* storage();
  const { guess, place, open, waiting } = values;
  return {
    preferences: { guess, place, open, waiting, sentAfter: Math.round(sentAfter) },
    initial,
    maximum,
    authority,
    leaf,
    renew,
    ping,
    connectWait,
    messageBytes: values.messageBytes,
    restartAfter: values.restartAfter.map((wait) => Duration.toMillis(read(wait))),
    recoverAfter: values.recoverAfter.map((wait) => read(wait)),
    /** The approval page's address, if one is set. Without it the page is where the project listens. */
    policy,
    page: { wait, grace, bytes: values.bodyBytes },
  };
}).pipe(
  Effect.provide(
    SettingGroup.layer(group, { version: "0.0.0" }).pipe(Layer.provide(NodeServices.layer)),
  ),
  Effect.mapError(storage),
);
export type HostSettings = Effect.Success<typeof settings>;
