/**
 * A middleware wraps the steps of a program's inputs, from inside the step.
 *
 * It is a service, as an `RpcMiddleware` is: the program names it, a `Layer` implements it, and a program whose
 * middleware has no layer does not compile where it is started. What it writes is kept with the step it wraps.
 *
 * @stability experimental
 * @since 0.1.0
 */
import { Context, type Effect, Schema } from "effect"
import type { CurrentProcess } from "./State.ts"
import type { CurrentStep } from "./Step.ts"

/**
 * The function a middleware is: it gets the step and returns the step to run in its place.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Middleware<ME> {
  <E, R>(
    step: Effect.Effect<void, E, R>,
    options: { readonly input: string }
  ): Effect.Effect<void, E | ME, R | CurrentStep | CurrentProcess>
}

/**
 * The class that `Service` returns.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface ServiceClass<Self, Key extends string, E extends Schema.Codec<any, any>>
  extends Context.ServiceClass<Self, Key, Middleware<E["Type"]>>
{
  readonly error: E
}

/**
 * Any middleware.
 *
 * @stability experimental
 * @category models
 * @since 0.1.0
 */
export interface Any extends Context.Key<any, Middleware<any>> {
  readonly error: Schema.Codec<any, any>
}

/**
 * Declares a middleware.
 *
 * **Details**
 *
 * `error` is the typed failure it can refuse a message with. It joins the errors of every program that uses it.
 *
 * **Example** (A middleware that keeps the time of the last step)
 *
 * ```ts
 * class Touched extends Middleware.Service<Touched>()("@acme/touched/Touched") {
 *   static readonly layer = Layer.succeed(Touched, (step) => Effect.tap(step, () => touch))
 * }
 * ```
 *
 * @stability experimental
 * @category constructors
 * @since 0.1.0
 */
export const Service = <Self>() =>
<const Key extends string, E extends Schema.Codec<any, any> = typeof Schema.Never>(
  key: Key,
  options?: { readonly error?: E | undefined }
): ServiceClass<Self, Key, E> =>
  Object.assign(Context.Service<Self, Middleware<E["Type"]>>()(key), {
    error: options?.error ?? Schema.Never
  }) as never
