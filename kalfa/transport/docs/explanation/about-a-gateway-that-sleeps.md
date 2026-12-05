# About a gateway that sleeps

A Durable Object that holds WebSockets can sleep while the sockets stay open. The platform drops the object from memory
after a short idle time, keeps the sockets, and wakes the object again when a message comes. This is what makes
thousands of idle connections cheap. It also means anything the object kept in memory is gone between two frames.

## Nothing in memory

So the gateway keeps nothing of a connection in memory but a lock, which only matters while a wake lasts. The
connection's id, its frame count and the app's note all live in the socket's attachment: a small value the platform
stores with each socket and keeps through a sleep. A `Connection` handed to a handler is built again from the
attachment for each event, and it is a few calls, not a socket.

That is why the note exists. An app that wants to remember who a connection is cannot use a variable: the next frame
may come to a new copy of the object. It saves a note instead, with a schema, and reads it back. The limit is the
platform's: an attachment holds about 16 KB of JSON, so a note is an id and a few numbers, not a history.

## Never key on a socket

The platform may hand the object the same socket object for every event of one wake, or a new one. After a sleep it is
always a new one. A gateway that put sockets in a `Map` would work in a quick test and lose connections in production.
So the gateway never keys on a socket's identity, and the stand-in for tests hands out a new socket object for every
event, to make that mistake fail early.

## Five calls, not a base class

The gateway is a service of five calls: one for each of the four things the platform calls on the class, and `push`
for the class's own methods. The class is the app's: a plain `DurableObject` that holds one `ManagedRuntime` and passes its own
arguments straight to the slots. Nothing in the package names the class, extends it or wraps it.

This keeps the class free to do other things: serve other routes, accept sockets of its own, use its storage. It also
keeps the package off any framework for Workers: it reads only the platform's own types. `effect` is its one required
peer, and those types an optional one. The runtime is built on the first event of each wake and needs no disposing,
since the gateway's Layer holds no fiber and no timer, and the platform drops the whole object when it sleeps.

## A stand-in held to the same laws

Tests cannot run real Durable Objects in every process. The stand-in holds a gateway in memory, sleeps when told, and
keeps the platform's rules: attachments cloned and size-checked, close events in their own event, messages delivered
while an earlier call still runs. The same laws run on the stand-in and on real workerd, so a rule the stand-in keeps
is a rule the platform was seen to keep.
