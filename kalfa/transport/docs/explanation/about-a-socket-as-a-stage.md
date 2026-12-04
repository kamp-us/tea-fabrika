# About a socket as one more stage

Most socket libraries give you an object with events: `onmessage`, `onclose`, `send`. You write the loop that reads,
parses, dispatches and writes back. `@kalfa/transport` gives you none of that. A socket is one more stage in a stream
chain, the same shape as `Stream.map`.

## A chain of plain functions

```text
values → encode → socket → decode → values
```

`encode` turns values into frames. `socket` sends those frames and gives back the frames the far end sends. `decode`
turns frames into values. Each is a plain function from one stream to another, so you put stages before and after it as
you would with any stream, and the types flow through: the schema's type goes in, the same type comes out, and each
failure the chain can raise is in its error type.

None of the five functions keeps anything from one frame to the next. There is no buffer of half-read messages, no
session object, no queue of replies waiting for ids. A frame is a whole message on its own. That is what lets the same
functions run in a Node process, a browser tab and a Durable Object that forgets everything between frames.

## The socket is Effect's

The package writes no socket code. `socket` asks for Effect's own `Socket.Socket` service, so any Layer that gives one
works: Node's WebSocket, the browser's, a test's memory pair. Swapping a real socket for a fake one is swapping a
Layer, and the chain does not change. The only socket code in the package is the memory pair, which exists because a
test needs a far end that keeps a browser's rules about close codes.

## The format is a service

How a value becomes text is the `Format` service. The package ships one, JSON-RPC 2.0, with one notification in each
frame and the trace where MCP carries it. The stream functions ask the service for every frame, so another format is
another Layer in its place.

Every frame is a notification, never a request with an id. Matching a reply to its question is a choice the app makes
in its own values, not a rule of the wire. The hello uses the same notifications with other method words, so a
connection never switches between two kinds of text.

## What it leaves out

The package does not retry, reconnect, buffer or rate-limit. A socket that breaks fails the stream with the socket's
own error, and what to do next is the caller's choice. It has no routes and no sign-in: the gateway's `fetch` is the
app's, and the hello carries the app's proof without reading it. These belong to the app because they change from one
app to the next, and a transport that guessed at them would be wrong for most.
