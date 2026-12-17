# The memory entry point

The Supervisor's records kept in memory, and read back in order.

```ts
import { SupervisorMemory } from "@kalfa/program/memory";
```

## `SupervisorMemory`

`Context.Service` keyed `@kalfa/program/SupervisorMemory`.

| Name                     | Type                                    | What it is                                                                                                                 |
| ------------------------ | --------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `SupervisorMemory.layer` | `Layer<Supervisor \| SupervisorMemory>` | Gives the `Supervisor` and `SupervisorMemory` over one list, so what a supervised process records is what `records` reads. |
| `records`                | `Effect<ReadonlyArray<Entry>>`          | Every record so far, in the order made.                                                                                    |

The list is lost when the app stops. It holds nothing else: the memory journal is
[`Journal.layerMemory`](./Journal.md#journallayermemory), at the root.

Each layer build is a new, empty list.
