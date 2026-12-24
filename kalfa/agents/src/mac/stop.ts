/**
 * Stops what an earlier process left running in a home, before that home is refused. It asks the container service that runs,
 * by the tool itself: every call of `@kalfa/container` begins with a list that starts a service which is down, and a refusal
 * starts nothing. A service that is down gives no answer here, so nothing is seen to stop.
 */
import { Duration, Effect, Schema, Stream } from "effect";
import { ChildProcess, type ChildProcessSpawner } from "effect/process";

/** Nobody saw it stop, so it may still run. `seen` is for the private log, and holds nothing that the tool printed. */
export class NotStopped extends Schema.TaggedError<NotStopped>()("NotStopped", {
  seen: Schema.String,
}) {}

/** What `@kalfa/container` runs unless its caller names another tool. The installed `kalfa` names none. */
const TOOL = "container";
/** For all three commands together. One that is cut off may then take two seconds more to be killed. */
const TIME = Duration.seconds(30);
const BYTES = 4 * 1024 * 1024;
const Listed = Schema.fromJsonString(
  Schema.Array(
    Schema.Struct({
      id: Schema.String,
      configuration: Schema.Struct({ labels: Schema.Record(Schema.String, Schema.String) }),
      status: Schema.Struct({ state: Schema.String }),
    }),
  ),
);
const unseen = (seen: string) => new NotStopped({ seen });

/**
 * Ends with the container of this name stopped, or with none there. One that does not have all of these labels is not
 * touched. It makes, starts and removes nothing.
 */
export const stopLeft = (
  spawner: ChildProcessSpawner.ChildProcessSpawner["Service"],
  { name, labels }: { readonly name: string; readonly labels: Readonly<Record<string, string>> },
): Effect.Effect<void, NotStopped> => {
  const run = Effect.fnUntraced(function* (args: ReadonlyArray<string>) {
    const child = yield* spawner.spawn(
      ChildProcess.make(TOOL, args, {
        stdin: "ignore",
        stderr: "ignore",
        forceKillAfter: "2 seconds",
      }),
    );
    let size = 0;
    const [code, stdout] = yield* Effect.all(
      [
        child.exitCode,
        child.stdout.pipe(
          Stream.mapEffect((chunk) => {
            size += chunk.length;
            return size <= BYTES ? Effect.succeed(chunk) : Effect.fail(unseen("printed too much"));
          }),
          Stream.mkUint8Array,
        ),
      ],
      { concurrency: "unbounded" },
    );
    if (code !== 0) return yield* unseen(`${args[0]} ended with ${code}`);
    return new TextDecoder().decode(stdout);
  }, Effect.scoped);
  /** Whether a program may run in our container. */
  const runs = Effect.gen(function* () {
    const listed = yield* run(["list", "--all", "--format", "json"]);
    const all = yield* Schema.decodeUnknownEffect(Listed)(listed).pipe(
      Effect.mapError(() => unseen("its list has another shape")),
    );
    const one = all.find(({ id }) => id === name);
    if (!one) return false;
    if (!Object.entries(labels).every(([key, text]) => one.configuration.labels[key] === text))
      return yield* unseen("a container of this name without our labels");
    return one.status.state !== "stopped";
  });
  return Effect.gen(function* () {
    if (!(yield* runs)) return;
    yield* run(["stop", name]);
    if (yield* runs) return yield* unseen("it still runs");
  }).pipe(
    Effect.catchTag("PlatformError", () => Effect.fail(unseen("the tool did not run"))),
    Effect.timeoutOrElse({
      duration: TIME,
      orElse: () => Effect.fail(unseen("the tool took too long")),
    }),
  );
};
