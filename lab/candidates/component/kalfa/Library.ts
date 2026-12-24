/**
 * A library as a function from a program to a program. It adds fields to the Model, messages and events, and sees every
 * step from outside: `inner` runs the program's own `update`. The result is an upstream component again.
 */
import { Schema } from "effect"
import { Component } from "effect/ui"
import { Step, type StepInfo, type StepService } from "./Step.ts"

type Fields = { readonly [key: string]: Schema.Codec<any, any> }
type Values<F extends Fields> = { readonly [K in keyof F]: F[K]["Type"] }

export interface Around<Model, Msg, Events> {
  /** The whole Model before this step, the library's fields included. */
  readonly model: Model
  readonly step: StepInfo
  /** Runs the program's own `update` on a message of the program. The library's own fields stay as they are. */
  readonly inner: (message: Msg) => After<Model, Events>
}
export interface After<Model, Events> { readonly model: Model; readonly events: ReadonlyArray<Events> }

/** What an earlier library put on a field of the Model with `forwardOnly`. */
export const isForwardOnly = (schema: Schema.Top): boolean => Schema.resolveAnnotations(schema)?.["kalfa/forwardOnly"] === true
/** Marks state that only ever goes forward, such as a counter of ids. Undo leaves it alone. */
export const forwardOnly = <S extends Schema.Top>(schema: S): S["Rebuild"] => schema.annotate({ "kalfa/forwardOnly": true } as never)

/** The Model's own schema as a struct, for a library that walks its fields. */
export const structOf = (component: { readonly definition: Component.Definition.Any }): Schema.Struct<Schema.Struct.Fields> => {
  const model = component.definition.model
  if (!("fields" in model) || !("mapFields" in model)) throw new Error(`"${component.definition.name}" needs a Schema.Struct as its Model before a library can add to it`)
  return model as unknown as Schema.Struct<Schema.Struct.Fields>
}
const tagsOf = (schema: Schema.Top) => "cases" in schema ? Object.keys((schema as unknown as { cases: object }).cases) : []

export const extend = <Name extends string, Props, Model, Msg, Events, R, const F extends Fields, Msg2 = never, Events2 = never>(
  self: Component.Members<Name, Props, Model, Msg, Events, R, never, {}>,
  options: {
    readonly model: F
    readonly init: Values<F>
    readonly message?: Schema.Codec<Msg2, any>
    readonly events?: Schema.Codec<Events2, any>
    readonly update: (message: NoInfer<Msg | Msg2>, around: Around<NoInfer<Model> & Values<F>, NoInfer<Msg>, NoInfer<Events | Events2>>) => After<NoInfer<Model> & Values<F>, NoInfer<Events | Events2>>
  }
): Component.Logic<Name, Props, Model & Values<F>, Msg | Msg2, Events | Events2, R | StepService> => {
  const { definition } = self
  const own = Object.keys(options.model)
  const struct = structOf(self)
  for (const key of own) if (Object.hasOwn(struct.fields, key)) throw new Error(`"${definition.name}" already has "${key}" in its Model`)
  const both = tagsOf(definition.message).filter((tag) => options.message !== undefined && tagsOf(options.message).includes(tag))
  if (both.length > 0) throw new Error(`"${definition.name}" already takes the message "${both[0]}"`)
  const without = (model: any) => {
    const rest = { ...model }
    for (const key of own) delete rest[key]
    return rest
  }
  const only = (model: any) => Object.fromEntries(own.map((key) => [key, model[key]]))
  const extended = Component.define({
    name: definition.name,
    props: definition.props,
    model: struct.mapFields((fields) => ({ ...fields, ...options.model })) as unknown as Schema.Codec<any, any>,
    message: (options.message === undefined ? definition.message : join(definition.message, options.message)) as Schema.Codec<any, any>,
    events: (options.events === undefined ? definition.events : join(definition.events, options.events)) as Schema.Codec<any, any>,
    reads: { ...definition.reads, "kalfa/step": Step }
  }).logic({
    init: ($: any): any => {
      const next = self.init($.props as Props)
      return $.set({ ...(next.model as object), ...options.init }).run(...next.commands as ReadonlyArray<any>).emit(...next.events as ReadonlyArray<never>)
    },
    update: ($: any, message: any): any => {
      let commands: ReadonlyArray<any> = []
      const after = options.update(message, {
        model: $.model,
        step: $.reads["kalfa/step"],
        inner: (message) => {
          const next = self.update(without($.model), message, $.props, undefined, $.reads)
          commands = next.commands
          return { model: { ...(next.model as object), ...only($.model) } as any, events: next.events }
        }
      })
      return $.set(after.model).run(...commands).emit(...after.events)
    },
    subscriptions: ({ model, props }: any) => (self.subscriptions?.(without(model), props) ?? []) as ReadonlyArray<any>
  } as any)
  return extended as any
}
/** Keeps the cases of both sides, so that a library on top can still see the tags. */
const join = (a: Schema.Top, b: Schema.Top): Schema.Top => {
  if (a.ast._tag === "Never") return b
  const union = Schema.Union([a, b])
  return Object.assign(union, { cases: { ...(a as any).cases, ...(b as any).cases } })
}
