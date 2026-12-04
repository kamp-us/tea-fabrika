# How-to guides

Each guide gets one job done, for someone who has sent values with the package before. If you have not, start with the
[tutorial](../tutorials/first-values.md). For every field and rule, see the [reference](../reference/index.md).

## The gateway in a Durable Object

- [How to mount the gateway in your own Durable Object class](./mount-the-gateway.md): build the gateway's runtime in
  the class, route the upgrade from `fetch`, and pass the platform's three socket events through.
- [How to keep a note on a connection](./keep-a-note.md): give the note a schema, save it and read it back after the
  object slept, and handle a `NoteError`.
- [How to end a connection](./end-a-connection.md): close it from a handler with your own code and reason, and know
  what a failing handler does.
- [How to test a gateway in memory](./test-a-gateway-in-memory.md): run your handlers in a stand-in Durable Object, put
  it to sleep between frames, and connect a stranger socket.

Sending to open pages from outside a handler, such as when a stream grows, is not in the package yet: today a
connection is reached only from inside one of its own handlers. Ticket
[#3223](https://github.com/kamp-us/tea-fabrika/issues/3223) adds it.

## Clients and streams

- [How to connect with a hello](./connect-with-a-hello.md): read the gateway's challenge, send your proof, read the
  app's answer, and answer the hello on the gateway's side.
- [How to stream values over a real socket](./stream-over-a-real-socket.md): run the stream chain over Node's
  WebSocket, and keep using the one connection `connect` opened.
- [How to carry a trace across a socket](./carry-a-trace.md): send each value with its span, and run the receiver's
  work under it.
- [How to keep a connection alive](./keep-a-connection-alive.md): name the ping interval, read a stall, and set how long
  `connect` waits, from code or from settings.
