---
"@kalfa/program": minor
---

A step reads its message's delivery id and metadata with `yield* Program.Step`. `Program.deliver(message, { id, metadata })` hands a message in with an inbox entry's id and metadata; a plain message gets a new id (a random UUID) and `{}`. Adds `Program.Step`, `Program.DeliveryId`, `Program.Metadata`, `Program.deliver` and the type `Program.Delivery`. Each `program.step` span carries `kalfa.program.delivery`, and a step's typed error is reported with its `Program.Step` in the reporting fiber's context. A delivery whose id or metadata got past the types ends the process with a defect that names which one.
