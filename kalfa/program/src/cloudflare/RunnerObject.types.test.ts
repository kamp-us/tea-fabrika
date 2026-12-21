// R17, the types of `RunnerObject` and `start` (ticket 2146): the runner asks for the app's services exactly when its programs need services
// beyond `Process`, refuses a supervised program, has no public member but its three calls, and `start` takes args exactly when the program
// declares them. They are checked by the compiler (`tsc`, and the root `typecheck`), and the file also runs under vitest by path: each line that
// must not compile sits in a thunk no one calls, with its `@ts-expect-error` above it, so a refusal that stops being a compile error fails `tsc`
// as an unused directive. The programs are made up.
import type * as cf from "@cloudflare/workers-types";
import { expectTypeOf, it } from "@effect/vitest";
import { Context, Effect, Layer, Schedule, Schema } from "effect";

import { Process, Program } from "../index.ts";
import {
  type Calls,
  type LedgerOf,
  RegisteredRunnerObject,
  RunnerObject,
  start,
  startHosted,
  supervise,
} from "./index.ts";

/** A service a program needs beyond `Process`. */
class Desk extends Context.Service<Desk, { readonly note: Effect.Effect<void> }>()(
  "RunnerObject.types/Desk",
) {}

const plain = Program.make("plain").pipe(Program.inputs(Schema.Finite, () => Effect.void));

const needing = Program.make("needing").pipe(
  Program.inputs(Schema.Finite, () => Effect.flatMap(Desk, (desk) => desk.note)),
);

const sending = Program.make("sending").pipe(
  Program.inputs(Schema.Finite, () => Effect.ignore(Process.send(Process.Name.make("other"), 1))),
);

const withArgs = Program.make("with-args", { args: Schema.Struct({ label: Schema.String }) }).pipe(
  Program.inputs(Schema.Finite, () => Effect.void),
);

const supervised = Program.supervise(plain, { restart: Schedule.recurs(1) });

declare const target: LedgerOf;

const ledger = () => target;

const desk = Layer.succeed(Desk, Desk.of({ note: Effect.void }));

/** A runner object's start, never called: the start lines only build their Effects. */
const runner: { readonly start: Calls["start"] } = {
  start: () => Promise.resolve({ _tag: "already_present" }),
};

// R17. Plant: type `programs` as any program at all (the supervised line compiles); make `services` always optional (the missing-services line
// compiles).
it("R17 type: services are asked for exactly when the programs need more than Process, a supervised program is refused, the class's public members are start, woken and alarm, and start's args follow the program", () => {
  // type: fixed programs cover each arm.
  const Plain = RunnerObject({ programs: [plain, sending], ledger });
  const Needing = RunnerObject({ programs: [plain, needing], ledger, services: () => desk });

  /** The members the platform's own base class has, but `alarm`, which the runner answers. */
  type Base = Exclude<keyof cf.CloudflareWorkersModule.DurableObject<unknown>, "alarm">;

  expectTypeOf<Exclude<keyof InstanceType<typeof Plain>, Base>>().toEqualTypeOf<
    "start" | "woken" | "alarm"
  >();
  expectTypeOf<Exclude<keyof InstanceType<typeof Needing>, Base>>().toEqualTypeOf<
    "start" | "woken" | "alarm"
  >();
  expectTypeOf(start(runner, { name: Process.Name.make("a"), program: plain })).toEqualTypeOf(
    start(runner, { name: Process.Name.make("b"), program: plain }),
  );
  expectTypeOf(
    start(runner, { name: Process.Name.make("a"), program: withArgs, args: { label: "x" } }),
  ).toEqualTypeOf(start(runner, { name: Process.Name.make("b"), program: plain }));

  const refused = [
    // @ts-expect-error: the programs need Desk, so services are asked for
    () => RunnerObject({ programs: [needing], ledger }),
    // @ts-expect-error: services that do not give what the programs need
    () => RunnerObject({ programs: [needing], ledger, services: () => Layer.empty }),
    // @ts-expect-error: a supervised program does not run on the runner yet
    () => RunnerObject({ programs: [supervised], ledger }),
    // @ts-expect-error: a program with args needs them
    () => start(runner, { name: Process.Name.make("a"), program: withArgs }),
    // @ts-expect-error: a program with none takes none
    () => start(runner, { name: Process.Name.make("a"), program: plain, args: { label: "x" } }),
  ];

  expectTypeOf(refused).toBeArray();
});

it("H7 type: a registered start requires its selection and exactly the program's args", () => {
  const place = Process.Place.make("host");
  const installed = { program: withArgs, version: "v" };
  const Hosted = RegisteredRunnerObject({ programs: [installed], place, ledger });
  const project = { place, runners: { getByName: () => ({ start: async () => ({}) }) } };
  const spec = { name: Process.Name.make("x"), request: "run", room: "public", ...installed };
  const args = { label: "a" };
  type Base = Exclude<keyof cf.CloudflareWorkersModule.DurableObject<unknown>, "alarm">;
  expectTypeOf<Exclude<keyof InstanceType<typeof Hosted>, Base>>().toEqualTypeOf<
    "start" | "woken" | "alarm"
  >();
  expectTypeOf(startHosted(project, { ...spec, args })).toEqualTypeOf(
    startHosted(project, { ...spec, program: plain }),
  );
  const refused = [
    // @ts-expect-error: the version is required
    () => startHosted(project, { name: spec.name, program: plain, request: "run", room: "public" }),
    // @ts-expect-error: the selected program needs args
    () => startHosted(project, spec),
    // @ts-expect-error: the selected program takes none
    () => startHosted(project, { ...spec, program: plain, args }),
    // @ts-expect-error: this installation needs Desk
    () => RegisteredRunnerObject({ programs: [{ program: needing, version: "v" }], place, ledger }),
  ];
  expectTypeOf(refused).toBeArray();
});

it("A1 type: bounded supervisors preserve args, services and the three calls", () => {
  const place = Process.Place.make("host");
  const project = { place, runners: { getByName: () => ({ start: async () => ({}) }) } };
  const policy = { waits: [0], exhaustion: "end" } as const;
  const installed = { program: supervise(withArgs, policy), version: "v" };
  const programs = [installed, { program: supervise(needing, policy), version: "v" }];
  const Hosted = RegisteredRunnerObject({ programs, place, ledger, services: () => desk });
  type Base = Exclude<keyof cf.CloudflareWorkersModule.DurableObject<unknown>, "alarm">;
  expectTypeOf<Exclude<keyof InstanceType<typeof Hosted>, Base>>().toEqualTypeOf<
    "start" | "woken" | "alarm"
  >();
  const spec = { name: Process.Name.make("x"), request: "run", room: "public", ...installed };
  expectTypeOf(startHosted(project, { ...spec, args: { label: "x" } })).toEqualTypeOf(
    startHosted(project, { ...spec, program: plain }),
  );
  const refused = [
    // @ts-expect-error: the supervised program takes args
    () => startHosted(project, spec),
    // @ts-expect-error: the program's args still have their original type
    () => startHosted(project, { ...spec, args: { label: 1 } }),
    // @ts-expect-error: only a recoverable policy can cross a wake
    () => startHosted(project, { ...spec, program: supervised }),
    () =>
      // @ts-expect-error: this schedule cannot be reconstructed
      RegisteredRunnerObject({ programs: [{ program: supervised, version: "v" }], place, ledger }),
    // @ts-expect-error: the runner supplies the restart log, the host still supplies Desk
    () => RegisteredRunnerObject({ programs, place, ledger }),
  ];
  expectTypeOf(refused).toBeArray();
});
it("C8 type: a child namespace accepts registered references and keeps the installation's needs", () => {
  const place = Process.Place.make("worker");
  const programs = [
    { program: needing, version: "v" },
    { program: withArgs, version: "v" },
  ];
  const Leaf = RegisteredRunnerObject({ programs, place, ledger, services: () => desk });
  const runners = () => ({
    getByName: (_id: string) => ({
      start: async (_ref: Parameters<InstanceType<typeof Leaf>["start"]>[0]) => ({}),
    }),
  });
  const Parent = RegisteredRunnerObject({ programs, place, ledger, services: () => desk, runners });
  expectTypeOf<InstanceType<typeof Parent>>().toEqualTypeOf<InstanceType<typeof Leaf>>();
  const refused = [
    // @ts-expect-error: adding a namespace cannot satisfy Desk
    () => RegisteredRunnerObject({ programs, place, ledger, runners }),
    () =>
      RegisteredRunnerObject({
        programs,
        place,
        ledger,
        services: () => desk,
        // @ts-expect-error: a namespace for legacy start payloads cannot run registered children
        runners: () => ({ getByName: () => runner }),
      }),
    // @ts-expect-error: an installed child still requires its args
    () => Process.startChild({ program: withArgs, name: Process.Name.make("child") }),
  ];
  expectTypeOf(refused).toBeArray();
});
