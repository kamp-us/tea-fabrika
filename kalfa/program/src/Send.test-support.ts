// What the send laws share, beside the process laws' lab and programs: a listener that notes what it heard, a relay whose step sends and dies
// where its message says, a restart policy whose answer waits at a gate, the plan's generators (a), (b), (d) and (e), and a plain model of
// what each target should hear. The package names no app's words, so every program here is made up.
import { Arbitrary, Cause, Duration, Effect, Layer, Schedule, Schema } from "effect";

import { Process, Program } from "./index.ts";
import { registries, remember } from "./internal/registry.ts";
import { between, CUTS, Lab, nameOf, pick, Poke } from "./Process.test-support.ts";

type Name = typeof Process.Name.Type;

type Failure = typeof Process.NoProcess.Type | typeof Process.SendConflict.Type;

/** The shared seed: a fixed seed makes a red run repeat. */
export const SEED = 213701;

// ---- the programs

/** A message a listener hears: the target it was sent to, who sent it, and the id it was sent with. */
export const Ping = Schema.TaggedStruct("ping", {
  to: Schema.String,
  from: Schema.String,
  id: Schema.String,
});

/** Where a listener notes what it heard, by the target's name. */
export const heardAt = (to: string): string => `heard/${to}`;

/** A program whose step notes each ping it heard, as `<from>/<id>`, under the target's name. */
export const listener = Program.make("listener").pipe(
  Program.inputs(Ping, (ping) =>
    Effect.flatMap(Lab, (lab) => lab.note(heardAt(ping.to), `${ping.from}/${ping.id}`)),
  ),
);

/** What a relay is told: send a poke labelled `label` to `to`, and on its first run die where `cut` says. */
export const Relay = Schema.TaggedStruct("relay", {
  cut: Schema.Literals([...CUTS, "none"]),
  to: Schema.String,
  label: Schema.String,
});

/** How a send answered, as a step notes it. */
const answered = (send: Effect.Effect<void, Failure, Process>) =>
  send.pipe(
    Effect.as("sent"),
    Effect.catchTag("NoProcess", (error) => Effect.succeed(`NoProcess ${error.process}`)),
  );

/**
 * A relay: its step sends a poke to the name its message gives, notes the answer under `relay/answers`, and on its first run of a label dies
 * before the send or after the tool kept its answer, as the message says.
 */
export const relay = Program.make("relay").pipe(
  Program.inputs(Relay, function* (message) {
    const lab = yield* Lab;
    const runs = yield* lab.tick(`relay/${message.label}`);

    if (message.cut === "before" && runs === 1) {
      return yield* Effect.die(new Error("the relay died before its send"));
    }

    yield* lab.note(
      "relay/answers",
      yield* answered(Process.send(nameOf(message.to), Poke.make({ label: message.label }))),
    );

    if (message.cut === "afterKept" && runs === 1) {
      return yield* Effect.die(new Error("the relay died after its send was kept"));
    }
  }),
);

/** The relay, supervised, so a step that dies runs again in a new life. */
export const relaySupervised = Program.supervise(relay, { restart: Schedule.recurs(3) });

/** A child whose init sends to `listener:early`: it never starts, since an init is not a step. */
export const early = Program.make("early").pipe(
  Program.init(() =>
    Process.send(nameOf("listener:early"), Ping.make({ to: "early", from: "init", id: "0" })),
  ),
  Program.inputs(Poke, () => Effect.void),
);

/** What the forged delivery's target takes: a value with a message and an id, as a `deliver` value has. */
const Wrapped = Schema.Struct({ message: Poke, id: Schema.String });

/** A program whose step notes the delivery id it reads and the id its message carries. */
export const witness = Program.make("witness").pipe(
  Program.inputs(Wrapped, function* (wrapped) {
    const step = yield* Program.Step;

    yield* Effect.flatMap(Lab, (lab) =>
      lab.note("witness", { step: step.id, carried: wrapped.id }),
    );
  }),
);

// ---- restart policies

/**
 * A restart policy whose answer waits at the lab's gate `policy`, then says yes after `wait` or no, as `says` gives: a name between a death
 * and its policy's answer stays there until the law opens the gate.
 */
export const gatedPolicy = (says: "yes" | "no", wait: Duration.Input = "0 millis") =>
  Schedule.fromStep(
    Effect.succeed((_now: number, _cause: Cause.Cause<unknown>) =>
      Effect.flatMap(Lab, (lab) => lab.gate("policy")).pipe(
        Effect.andThen(
          says === "yes"
            ? Effect.succeed<[number, Duration.Duration]>([0, Duration.fromInputUnsafe(wait)])
            : Cause.done(0),
        ),
      ),
    ),
  );

// ---- (a): send runs, and the plain model

export const SENDERS = ["app", "p:1", "p:2"] as const;

export const TARGETS = ["t:0", "t:1"] as const;

const IDS = ["id-0", "id-1", "id-2", "id-3"] as const;

/** One drawn send. */
interface Sent {
  readonly sender: (typeof SENDERS)[number];
  readonly target: (typeof TARGETS)[number];
  readonly id: (typeof IDS)[number];
}

/** (a) 1 to 25 sends from three senders to two targets, each id from a pool of four per sender. */
export const sendRuns = Arbitrary.array(
  Arbitrary.all({ sender: pick(SENDERS), target: pick(TARGETS), id: pick(IDS) }),
  { minLength: 1, maxLength: 25 },
);

/** The call options of a drawn sender: the app names no caller; a made-up process has a fixed pid. */
export const optionsOf = (sent: Sent) =>
  sent.sender === "app"
    ? { id: sent.id }
    : {
        id: sent.id,
        caller: {
          name: sent.sender,
          pid: Process.Pid.make(`pid-of-${sent.sender.replace(":", "-")}`),
        },
      };

/** What each target should hear, in order: each sender and id once, a repeat of the same sender and id adding nothing. */
export const heardBy = (
  sends: ReadonlyArray<Sent>,
): Record<(typeof TARGETS)[number], ReadonlyArray<string>> => {
  const seen = new Set<string>();
  const heard: Record<string, Array<string>> = { "t:0": [], "t:1": [] };

  for (const sent of sends) {
    const key = `${sent.sender}/${sent.id}`;

    if (!seen.has(key)) {
      seen.add(key);
      heard[sent.target]?.push(key);
    }
  }

  return { "t:0": heard["t:0"] ?? [], "t:1": heard["t:1"] ?? [] };
};

// ---- (b): target fates

/** The fates D3 keeps a message through: owed a restart in its wait, or down while its policy is asked, then a yes or a no. */
export const KEPT_FATES = ["restarting", "downYes", "downNo"] as const;

/** The fates D4 refuses: every fate that is not live and not owed a restart. */
export const REFUSED_FATES = [
  "neverStarted",
  "starting",
  "startingAfterDeath",
  "terminating",
  "shutdown",
  "killed",
  "noPolicy",
  "ranOut",
] as const;

// ---- (d): name reuse

/** (d) How many messages the ended process leaves unread, 0 to 3, and how many the new one is sent, 1 to 3. */
export const reuses = { unread: between(0, 3), fresh: between(1, 3) };

// ---- (e): misfit messages

/** A misfit's kind: a wrong tag, a field of the wrong type, or a value with no JSON form. */
const MISFITS = ["tag", "field", "noJson"] as const;

/** (e) A value the sender's types accept that the target's inputs schema cannot save. */
export const misfits = Arbitrary.all({
  kind: pick(MISFITS),
  text: Arbitrary.schema(Schema.String),
  number: between(-1000, 1000),
}).pipe(
  Arbitrary.map(({ kind, text, number }): unknown => {
    switch (kind) {
      case "tag":
        return { _tag: `not-${text}`, label: text };
      case "field":
        return { _tag: "poke", label: number };
      case "noJson":
        return { _tag: "poke", label: BigInt(number) };
    }
  }),
);

// ---- the service, watched

/**
 * The process service over the real one, with a count of each send the service ran, by target, and, for the cut after `execute`, a defect once
 * the real send to `dieAfter` has answered, the first time only: the tool keeps no answer, so the step runs again with the same key.
 */
export const sending = (dieAfter: string | undefined) => {
  const sends = new Map<string, number>();

  const layer = Layer.effect(
    Process,
    Effect.gen(function* () {
      const real = yield* Process;
      const registry = registries.get(real);

      if (registry === undefined) {
        return yield* Effect.die(new Error("the real service has no registry"));
      }

      return remember(
        Process.of({
          ...real,
          send: (name: Name, message, options) =>
            real.send(name, message, options).pipe(
              Effect.andThen(() => {
                const count = (sends.get(name) ?? 0) + 1;

                sends.set(name, count);

                return name === dieAfter && count === 1
                  ? Effect.die(new Error("the step died after the send answered"))
                  : Effect.void;
              }),
            ),
        }),
        registry,
      );
    }),
  );

  return { layer, sends };
};
