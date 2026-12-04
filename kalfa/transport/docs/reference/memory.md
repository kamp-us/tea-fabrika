# The memory pair

`@kalfa/transport/memory` gives two joined sockets for a test.

```ts
import * as MemorySocket from "@kalfa/transport/memory";
```

## `pair`

`Effect<readonly [Socket.Socket, Socket.Socket], never, Scope>`. What one end writes, the other end reads, in order.
The first end is the client's, the second stands in for the gateway's. Both close when the scope ends.

- Closing the reader scope of an end fails a pull waiting on it. The far end reads every frame written before, then a
  close of code 1000.
- A `CloseEvent` written to the first end closes both with its code and reason, when a browser's `WebSocket.close`
  would take the code: 1000, or 3000 to 4999. Any other code fails the write with a `SocketWriteError` holding an
  `InvalidAccessError`, and closes nothing.
- The second end sends any close code, as a gateway may.
- A write to an end that closed itself fails with `SocketWriteError`.
- A write to an end whose far end closed is dropped and fails nothing, as a WebSocket drops it. The close reaches the
  reader.
- The queues have no capacity limit, as a browser's `WebSocket.send` has none.
