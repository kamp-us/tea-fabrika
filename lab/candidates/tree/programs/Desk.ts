import { Effect, Layer, Schedule, Schema } from "effect"
import { Program } from "../kalfa/index.ts"
import * as Life from "../lib/Life.ts"
import * as Monitor from "../lib/Monitor.ts"
import * as Supervisor from "../lib/Supervisor.ts"
import { Notes } from "./Notes.ts"
import { Watch } from "./Watch.ts"

/** Keeps Notes and Watch running. A bug in one never stops the other. */
export const Desk = Supervisor.make("desk")

export const DeskLayer = Supervisor.layer(Desk, {
  children: [
    Supervisor.child(Notes, { name: "notes" }),
    Supervisor.child(Watch, { name: "watch", args: { folder: "repo" } })
  ],
  restart: Schedule.exponential("1 second").pipe(Schedule.upTo({ times: 3 }))
})

/** Writes a note each time something it looks after ends. */
export const Log = Program.make("log", {
  inputs: {
    follow: Schema.Struct({ name: Schema.String }).annotate({ description: "Note the next end of a process." }),
    ended: Monitor.Down
  },
  error: Life.NoProcess
}).pipe(Life.acting)

export const LogLayer = Log.toLayer({
  follow: ({ name }) => Effect.asVoid(Monitor.monitor(Log, "ended", name)),
  ended: ({ process, reason }) => Life.send(Notes, "notes", "save", { text: `${process} ended: ${reason._tag}` })
}).pipe(Layer.provide(Life.layer))
