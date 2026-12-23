import { X509Certificate } from "node:crypto";

import { type KeyId, Sender } from "@kalfa/identity";
import { EntryId, Ledger, Revision } from "@kalfa/ledger";
import { Process } from "@kalfa/program";
import { Context, Effect, Equal, Schema, Stream, Duration, Result, type Scope } from "effect";
import type { Socket } from "effect/socket";

import { connect, type Link } from "./Connection.ts";
import { Binding, type ProjectHost } from "./Gateway.ts";
import { type Personal } from "./Preparation.ts";
import {
  type ConnectionFailed,
  failed,
  ProjectFile,
  parseFile,
  storage,
  strict,
  trust,
} from "./ProjectFile.ts";
import { routing } from "./Routing.ts";
import { stamped } from "./Writers.ts";

const Saved = Schema.Struct({ file: ProjectFile, binding: Schema.optionalKey(Binding) });
const Evidence = Schema.Struct({
  previous: Schema.NonEmptyString,
  ca: Schema.NonEmptyString,
  binding: Binding,
});
export type Evidence = typeof Evidence.Type;
const stream = "os/trust";
export const history = Effect.fnUntraced(function* (ledger: Ledger["Service"]) {
  const entries = yield* Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(
    Effect.mapError(storage),
  );
  const last = entries.at(-1);
  const saved = last
    ? yield* Schema.decodeUnknownEffect(Saved, strict)(last.body).pipe(Effect.mapError(storage))
    : undefined;
  return { saved, revision: Revision.make(entries.length) };
});

const sameAuthority = (left: string, right: string) =>
  Effect.try({
    try: () => new X509Certificate(left).raw.equals(new X509Certificate(right).raw),
    catch: trust,
  });

// The project operator produces this on the trusted host, for separate handoff.
// It never travels in a project file or over the proposed replacement socket.
export const handoff = Effect.fnUntraced(function* (
  host: ProjectHost,
  key: KeyId,
  previous: string,
  ca: string,
) {
  const binding = yield* host.current(key);
  return Evidence.make({ previous, ca, binding });
});

type Dial = (file: ProjectFile) => Effect.Effect<Socket.Socket, ConnectionFailed, Scope.Scope>;
export const once = Effect.fnUntraced(function* (
  home: Personal,
  input: string | undefined,
  dial: Dial,
  confirmation?: Evidence,
) {
  const p = yield* home.saved;
  const { saved, revision } = yield* history(home.ledger);
  const file = yield* parseFile(input ?? JSON.stringify(saved?.file) ?? "");
  if (file.project !== p.project) return yield* trust();
  if (saved && !(yield* sameAuthority(saved.file.ca, file.ca))) {
    if (!confirmation || !saved.binding) return yield* trust();
    const evidence = yield* Schema.decodeUnknownEffect(
      Evidence,
      strict,
    )(confirmation).pipe(Effect.mapError(trust));
    if (
      !Equal.equals(evidence.binding, saved.binding) ||
      !(yield* sameAuthority(evidence.previous, saved.file.ca)) ||
      !(yield* sameAuthority(evidence.ca, file.ca))
    )
      return yield* trust();
  }
  // This computer's own writer. It keeps what the computer trusts, before and after a project knows it.
  const self = Sender.cases.computer.make({ key: p.key, actsFor: p.human });
  const { runner } = yield* stamped(Context.make(Ledger, home.ledger), [self]);
  const save = (next: typeof Saved.Type) =>
    runner
      .transaction((tx) => {
        if (tx.head(stream).revision !== revision) return Result.fail(storage());
        if (Equal.equals(next, saved)) return Result.void;
        const placed = tx.append(stream, EntryId.make(crypto.randomUUID()), {
          type: "trust",
          body: next,
        });
        return Result.isFailure(placed) ? Result.fail(storage(placed.failure)) : Result.void;
      })
      .pipe(Effect.mapError(storage), Effect.flatMap(Effect.fromResult));
  const signer = yield* home.signer(p);
  const link = yield* dial(file).pipe(
    Effect.flatMap((socket) => connect(socket, p, signer)),
    Effect.tapError((e) => (!saved && e.reason === "temporary" ? save({ file }) : Effect.void)),
  );
  if (saved?.binding && !Equal.equals(saved.binding, link.binding)) return yield* trust();
  yield* save({ file, binding: link.binding });
  return { ...link, file };
});

export const diagnostic = (error: ConnectionFailed, name: string) => {
  switch (error.reason) {
    case "trust":
      return `Couldn’t verify ${name}. Get a fresh file from the project computer. [os.trust]`;
    case "file":
      return "Get a valid project file from the project computer. [os.file]";
    case "access":
      return "Check this laptop’s access on the project computer. [os.access]";
    case "temporary":
      return `Waiting for ${name}.`;
    case "storage":
      return "Check the local computer’s saved state. [os.storage]";
    case "unknown":
      return "Connection stopped. Check the local network and restart. [os.unknown]";
  }
};
// The disposable installer verifies the first link before opening its runner.
// Only the installed worker gets that link, including on an explicit sync.
export const Installed = Context.Reference<{
  readonly first?: Link;
  readonly waiting?: () => void;
  readonly connected: (
    sync: Effect.Effect<void, ConnectionFailed> | undefined,
    link?: Link,
  ) => void;
}>("@kalfa/os/Installed", { defaultValue: () => ({ connected: () => {} }) });
export const run = Effect.fnUntraced(function* (
  home: Personal,
  input: string | undefined,
  dial: Dial,
  output: (line: string) => Effect.Effect<void>,
  retry: { initial: Duration.Duration; maximum: Duration.Duration },
  connected: (link: Link) => Effect.Effect<void> = () => Effect.void,
  calls?: ReturnType<typeof routing>,
) {
  const file = yield* history(home.ledger).pipe(
    Effect.flatMap(({ saved }) => parseFile(input ?? JSON.stringify(saved?.file) ?? "")),
    Effect.tapError((error) => {
      calls?.stop(error);
      return output(diagnostic(error, "the project"));
    }),
  );
  const session = yield* Installed;
  let first = session.first;
  let supplied = input;
  let waits = 0;
  let hinted = false;
  for (;;) {
    const attempt = yield* Effect.result(
      Effect.scoped(
        Effect.gen(function* () {
          const link = first ?? (yield* once(home, supplied, dial));
          first = undefined;
          supplied = undefined;
          waits = 0;
          hinted = false;
          yield* output(`Connected to ${file.name} as ${link.binding.sender.actsFor}.`);
          yield* connected(link);
          // A standalone sign-in has no installed personal programs. It can
          // resume outbound mail, but only a runner may accept deliveries.
          const { binding } = link;
          const worker =
            calls ??
            routing({
              ledger: home.ledger,
              computer: { project: binding.project, place: Process.Place.make("personal") },
              root: binding.issuer,
              binding,
              senders: [binding.sender],
              programs: [],
              outgoingOnly: true,
            });
          if (calls) {
            session.connected(worker.sync(link), link);
            yield* Effect.addFinalizer(() => Effect.sync(() => session.connected(undefined)));
          }
          return yield* worker.serve(link, retry.initial, output);
        }),
      ),
    );
    const error = Result.isFailure(attempt) ? attempt.failure : failed("temporary")();
    if (error.reason !== "temporary") {
      calls?.stop(error);
      yield* output(diagnostic(error, file.name));
      return yield* error;
    }
    if (!waits) {
      session.waiting?.();
      yield* output(diagnostic(error, file.name));
    }
    const cap = Duration.toMillis(retry.maximum);
    const delay = Math.min(cap, Duration.toMillis(retry.initial) * 2 ** waits);
    if (!hinted && delay === cap && waits > 1) {
      hinted = true;
      yield* output("Check the local network and the project computer’s local name.");
    }
    waits++;
    yield* Effect.sleep(delay);
  }
});
