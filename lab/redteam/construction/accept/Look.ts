/**
 * Examines a change without accepting it: new code, over the saved data, with a ledger that refuses every write.
 *
 * The kernel is used as it is. It looks, constructs, checks, and then tries to claim. That one refused entry is what accepting would write.
 * A question for the head of a stream is an append that can never land (`nowhere` in `Store.ts`), so it is let through.
 */
import { RemoteLedger, Revision } from "@kalfa/ledger"
import { Effect, Exit, Schedule, Schema, Stream } from "effect"
import { Process, type Program } from "../kit.ts"

export type Seen =
  | { readonly fits: false; readonly problems: ReadonlyArray<string> }
  | {
    readonly fits: true
    /** States that would be saved fresh. */
    readonly adds: ReadonlyArray<string>
    readonly renames: Readonly<Record<string, string>>
    /** Accepted messages that wait and that the new code cannot read. Accepting would use them up. */
    readonly unreadable: ReadonlyArray<string>
  }

export const look = (program: Program.Any, id: string): Effect.Effect<Seen, unknown, any> =>
  Effect.gen(function*() {
    const real = yield* RemoteLedger
    let claim: any
    const readOnly = RemoteLedger.of({
      ...real,
      append: ((stream: string, name: any, entry: any, options: any) => {
        if (options?.expectedRevision === Number.MAX_SAFE_INTEGER) return real.append(stream as never, name, entry, options)
        if (stream === `steps/${id}`) claim ??= entry.body
        return Effect.fail({ _tag: "OnlyLooking" })
      }) as never
    })
    const exit = yield* Effect.exit(Effect.scoped(Process.make(program, { id, restart: Schedule.recurs(0) } as any) as Effect.Effect<any, any, any>).pipe(
      Effect.provideService(RemoteLedger, readOnly)
    ))
    if (claim === undefined) {
      const error: any = Exit.isFailure(exit) ? exit.cause.reasons.flatMap((reason: any) => reason.error ?? [])[0] : undefined
      return error?._tag === "NotOpened" ? { fits: false, problems: error.problems } : yield* exit
    }
    const inputs = { ...program.inputs, ...program.merged }
    const waiting = yield* Stream.runCollect(real.read(`inbox/${id}` as never, Revision.make(claim.cursor)))
    const unreadable = waiting.filter(({ body, type }) =>
      inputs[type] === undefined || Exit.isFailure(Schema.decodeUnknownExit(Schema.toCodecJson(inputs[type]!) as any)(body))
    ).map(({ id }) => id as string)
    return { fits: true, adds: claim.changes.map((change: any) => change.state), renames: claim.renamed ?? {}, unreadable }
  })
