---
"@kalfa/program": minor
---

The trusted project runner can switch a shared service between messages. The process keeps
its id, inbox and journal. If it has saved state, the pack build must identify each key's
schema and the replacement must read and write those values unchanged. A private schema,
duplicate key or unsupported declaration keeps the current version running.
