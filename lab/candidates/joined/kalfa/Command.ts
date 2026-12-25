/**
 * A command is outside work. A step asks for it and does not wait: the request is saved with the step, by name and
 * arguments. The work runs outside any step, and its answer is a message like any other, with a step of its own.
 *
 * Work whose answer was taken in never runs again. A stop before that runs it again under the same id, so work that must
 * not happen twice hands that id to whoever does it.
 */
import { Effect, Schema, type Schedule } from "effect"
import { claim, codec, type Construction, type Outside } from "./Construction.ts"
import type { CurrentProcess } from "./State.ts"
import { CurrentStep } from "./Step.ts"

const TypeId = "~@kalfa/lab/joined/Command"

/** A command of a process that asks for it with a `Payload`. */
export interface Command<in Payload> {
  readonly [TypeId]: (_: Payload) => void
  readonly name: string
}

/** @internal */
export interface Any {
  readonly name: string
  readonly payload: Schema.Top
  readonly success: Schema.Top
  readonly error: Schema.Top
  readonly mode: "queue" | "concurrent"
  readonly start: unknown
  readonly retry: Schedule.Schedule<unknown> | undefined
  readonly renamedFrom: ReadonlyArray<string>
  readonly run: (payload: any, request: { readonly id: string }) => Effect.Effect<any, any, any>
  readonly onSuccess: (value: any, payload: any) => Effect.Effect<void, never, any>
  readonly onFailure: (error: any, payload: any) => Effect.Effect<void, never, any>
}

type Fields = Schema.Struct.Fields
type StepNeeds<R> = Exclude<R, CurrentStep | CurrentProcess>

interface Common<Payload extends Fields, Success extends Schema.Codec<any, any>> {
  readonly payload: Payload
  readonly success: Success
  /** `queue`, when left out: one at a time in the order asked, so an old answer never lands after a newer one. */
  readonly mode?: "queue" | "concurrent" | undefined
  /** For work that goes on by itself: whenever the process opens and no request of this command waits, it is asked for with this. */
  readonly start?: Schema.Struct<Payload>["~type.make.in"] | undefined
  /** How often work that dies is tried again. Then the request is stuck, and the others go on. */
  readonly retry?: Schedule.Schedule<unknown> | undefined
  readonly renamedFrom?: ReadonlyArray<string> | undefined
}

/**
 * Makes a command of the program that is being constructed.
 *
 * `run` is an ordinary effect: it may wait, try again and use the host's services, which become requirements of the
 * program's layer. `onSuccess` and `onFailure` are steps. They get the answer, and what was asked.
 */
export const make: {
  <const Payload extends Fields, Success extends Schema.Codec<any, any>, Failure extends Schema.Codec<any, any>, Needs = never, Ok = never, Bad = never>(
    name: string,
    options: Common<Payload, Success> & {
      readonly error: Failure
      readonly run: (payload: Schema.Struct<Payload>["Type"], request: { readonly id: string }) => Effect.Effect<Success["Type"], Failure["Type"], Needs>
      readonly onSuccess: (value: Success["Type"], payload: Schema.Struct<Payload>["Type"]) => Effect.Effect<void, never, Ok>
      readonly onFailure: (error: Failure["Type"], payload: Schema.Struct<Payload>["Type"]) => Effect.Effect<void, never, Bad>
    }
  ): Effect.Effect<Command<Schema.Struct<Payload>["~type.make.in"]>, never, Construction | Outside<Needs> | StepNeeds<Ok> | StepNeeds<Bad>>
  <const Payload extends Fields, Success extends Schema.Codec<any, any>, Needs = never, Ok = never>(
    name: string,
    options: Common<Payload, Success> & {
      readonly run: (payload: Schema.Struct<Payload>["Type"], request: { readonly id: string }) => Effect.Effect<Success["Type"], never, Needs>
      readonly onSuccess: (value: Success["Type"], payload: Schema.Struct<Payload>["Type"]) => Effect.Effect<void, never, Ok>
    }
  ): Effect.Effect<Command<Schema.Struct<Payload>["~type.make.in"]>, never, Construction | Outside<Needs> | StepNeeds<Ok>>
} = (name: string, { renamedFrom = [], ...options }: any): any =>
  claim(name, (names, full) => {
    const command: Any = {
      error: Schema.Never,
      mode: "queue",
      start: undefined,
      retry: undefined,
      onFailure: () => Effect.void,
      ...options,
      name: full,
      payload: Schema.Struct(options.payload),
      renamedFrom: renamedFrom.map((old: string) => `${full.slice(0, -name.length)}${old}`)
    }
    return names.add("commands", names.commands, full, command)
  })

/** Asks for a command. It runs once this step is kept, and not at all if the step is not. */
export const request = <Payload>(self: Command<Payload>, payload: NoInfer<Payload>): Effect.Effect<void, never, CurrentStep> =>
  CurrentStep.use((step) => {
    const { name, payload: schema } = self as unknown as Any
    const made = (schema as Schema.Struct<any>).makeEffect(payload as never)
    return Effect.flatMap(
      Effect.orDie(Effect.flatMap(made, Schema.encodeUnknownEffect(codec(schema)))) as Effect.Effect<Schema.Json>,
      (json) => step.request(name, json)
    )
  })
