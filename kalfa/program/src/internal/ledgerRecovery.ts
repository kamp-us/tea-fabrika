import { type RemoteLedger, Revision } from "@kalfa/ledger";
import { Effect, Equal, Exit, Option, Result, Schema, Stream } from "effect";

import type { Any } from "../Program.ts";
import { keepOnExhaustion, type Registrations, type Starting } from "./facts.ts";
import { factsIn, unavailable } from "./ledgerFacts.ts";
import { remaining } from "./ledgerLocalRestart.ts";
import { runnableOf } from "./parts.ts";
import { buildOf, notStarted, type Saved, type Installation } from "./registry.ts";
import { type Id, Name, type Place } from "./schemas.ts";
import { Writer } from "./self.ts";
import { withoutStep } from "./step.ts";
import { PROCESSES } from "./streams.ts";
import { waitsOf } from "./supervise.ts";

const invalid = (reason: string) => Effect.die(new Error(reason));

const argumentsOf = Effect.fnUntraced(function* (start: Starting, program: object) {
  const { parts } = runnableOf(program);
  const hasArgs = Object.hasOwn(start, "args");
  if (hasArgs !== (parts.args !== undefined)) return yield* invalid("missing or unexpected args");
  const args =
    parts.args === undefined
      ? undefined
      : yield* Schema.decodeUnknownEffect(Schema.toCodecJson(parts.args), {
          onExcessProperty: "error",
        })(start.args).pipe(Effect.updateContext(withoutStep), Effect.orDie);
  // A permissive decoder can turn malformed text into a different value (for example NaN).
  // Require the wire form this exact program would have recorded.
  if (parts.args !== undefined) {
    const wire = yield* Schema.encodeUnknownEffect(Schema.toCodecJson(parts.args))(args).pipe(
      Effect.updateContext(withoutStep),
      Effect.orDie,
    );
    if (!Equal.equals(wire, start.args)) return yield* invalid("invalid argument encoding");
  }
  if (parts.checkArgs)
    yield* Effect.fromResult(parts.checkArgs(args, hasArgs ? 1 : 0)).pipe(Effect.orDie);
  if (parts.prepare) yield* parts.prepare({ args, hasArgs }).pipe(Effect.orDie);
  return args;
});

const requestOf = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Tuple([Schema.String, Schema.String])),
);

interface Closing {
  readonly start: Starting;
  readonly pending: boolean;
  readonly children: Closing[];
}

/** Read every registration, including starts still waiting for their first ready fact. */
export const registrationsOn = Effect.fnUntraced(function* (ledger: RemoteLedger["Service"]) {
  const streams = yield* unavailable(Stream.runCollect(ledger.streams(PROCESSES)));
  const histories = yield* Effect.forEach(streams, (stream) =>
    Effect.gen(function* () {
      const name = yield* Schema.decodeUnknownEffect(Name)(stream.slice(PROCESSES.length)).pipe(
        Effect.orDie,
      );
      const entries = yield* unavailable(Stream.runCollect(ledger.read(stream, Revision.make(0))));
      const read = factsIn(entries, name, stream);
      if (Result.isFailure(read)) return yield* invalid(read.failure);
      return read.success;
    }),
  );
  return histories.sort((a, b) => a.claimed - b.claimed);
});

/** Only the sole owner can finish interrupted releases or resume these exact registrations. */
export const recoverable = Effect.fnUntraced(function* (
  ledger: RemoteLedger["Service"],
  registrations: Registrations,
  place: Place,
  programs: ReadonlyArray<Any>,
  versions: ReadonlyMap<Any, string> | undefined,
  root: Id | undefined,
  holdOnExhaustion?: (name: Name) => boolean,
  installation?: Installation,
) {
  const catalog = new Map<string, Any>();
  const key = (name: string, version?: string) => JSON.stringify([name, version]);
  const installed = new Map<object, string | undefined>();
  for (const program of programs) {
    const { parts } = runnableOf(program);
    const identity = key(parts.name, versions?.get(program));
    if (!installation && catalog.has(identity)) return yield* invalid("ambiguous program");
    catalog.set(identity, program);
    installed.set(program, versions?.get(program));
  }
  const histories = yield* registrationsOn(ledger);
  const saved: Saved[] = [];
  const owners = new Map<Id, Starting>();
  const release: Closing[] = [];
  const closing = new Map<string, Closing>();
  for (const history of histories) {
    const { holder: start, life, answers, first, exhausted } = history;
    if (start === undefined) {
      if (life.started !== undefined) return yield* invalid("missing registration");
      continue;
    }
    if (start.place !== place || owners.has(start.id))
      return yield* invalid("invalid registration");
    const [owner] = requestOf(start.request);
    const parent = start.parent;
    if (parent?.id !== undefined && owner === parent.id) {
      const issuer = owners.get(parent.id);
      if (issuer !== undefined && issuer.process !== parent.process)
        return yield* invalid("invalid parent");
    } else if (
      root !== undefined &&
      (parent?.id !== root || parent.process !== "root" || !start.room)
    ) {
      return yield* invalid("invalid root");
    }
    owners.set(start.id, start);
    const pending = first === undefined && !answers.has(start.request);
    const held =
      (life.fate._tag === "down" && life.local?._tag !== "restart") ||
      (keepOnExhaustion(start, holdOnExhaustion) && exhausted);
    const flow = closing.get(owner);
    if (life.closing || flow || (!pending && !held && life.fate._tag === "gone")) {
      const stop: Closing = { start, pending, children: [] };
      (flow?.children ?? release).push(stop);
      if (start.role === "flow") closing.set(start.id, stop);
      continue;
    }
    if (first !== undefined) {
      const journal = yield* unavailable(
        Stream.runHead(ledger.read("journal/" + start.journal, Revision.make(0))),
      );
      if (Option.isNone(journal) || journal.value.type !== "opened")
        return yield* invalid("missing journal");
    }
    if (installation?.waiting.has(start.id)) continue;
    const program = installation
      ? installation.resolve(start)
      : catalog.get(key(start.program, start.version));
    if (
      program === undefined ||
      !installed.has(program) ||
      installed.get(program) !== start.version
    )
      return yield* invalid("missing program or version");
    const args = yield* argumentsOf(start, program);
    const local = start.role === "root" && start.version && waitsOf(runnableOf(program).policy);
    if (start.waits && !local) return yield* invalid("missing local restart policy");
    const allowance = local
      ? yield* remaining(ledger, start, history).pipe(
          Effect.provideService(Writer, buildOf(program, installed, installation)),
        )
      : undefined;
    saved.push({
      start,
      program,
      owner,
      args,
      first,
      held,
      ...(allowance ? { remaining: allowance } : {}),
    });
  }
  // Mirror a live stop. A flow closes before its children and waits for each subtree
  // in reverse sibling order. A durable close before readiness ends that request too.
  const finish = ({ start, pending, children }: Closing): Effect.Effect<void> =>
    Effect.gen(function* () {
      yield* Effect.orDie(registrations.close(start));
      for (const child of children.toReversed()) yield* finish(child);
      yield* Effect.orDie(
        registrations.finish(
          start,
          pending ? { _tag: "not_started", reason: notStarted(Exit.interrupt()) } : undefined,
        ),
      );
    }).pipe(
      Effect.provideService(
        Writer,
        buildOf(
          installation
            ? installation.resolve(start)
            : catalog.get(key(start.program, start.version)),
          installed,
          installation,
        ),
      ),
    );
  for (const stop of release.toReversed()) yield* finish(stop);
  return { saved, installed };
});
