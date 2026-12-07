# Transport

How values move between two places: the socket, the connection and the gateway, and the frames that cross them.
Who is talking belongs to Identity, and mail and pipes between programs belong to Program.

## Language

**Transport**:
A protocol for moving frames between two places, plus the Layers that make its sockets, such as WebSocket and WebRTC.
_Avoid_: link, channel, network layer, Rpc

**Socket**:
One end of a two-way stream of frames between two places.
_Avoid_: pipe, port

**Connection**:
One client's socket, held open at the gateway. A signal names the connection it is for.
_Avoid_: link, session, line, peer; `Link` (fabrika/'s today's name for the client's side of a connection's life)

**Connection id**:
The id the gateway gives one connection when it accepts it, lasting as long as the connection. A connection can watch
a pid the way a process's monitor does, and its watches end when the connection does.
_Avoid_: session, pid, process id; `session` and `ConnectionId` (fabrika/'s today's names, one id given twice)

**Held socket**:
The platform's own socket that a Durable Object accepted to sleep with; the gateway uses four of its calls (send, close, and reading and writing its attachment) and nothing else.
_Avoid_: hibernatable socket, raw socket, server socket, WebSocket wrapper

**Tag**:
A word the app gives a connection when the gateway accepts it, so a push can pick that connection later; set once,
never changed, at most 9 for one connection.
_Avoid_: topic, room, channel, group, label; the held socket's tags (fabrika/'s today's name)

**Push**:
The gateway sending one value, as one frame, to the open connections a tag or an id picks, from outside any handler.
_Avoid_: broadcast, publish, notify, fan-out; `notify` (fabrika/'s today's name)

**Target**:
Who one push goes to: every open connection that carries a tag, or the one connection with an id.
_Avoid_: audience, recipients, destination, selector

**Note**:
The small value the app keeps with one connection at the gateway; it lives through the gateway sleeping between frames, and ends with the connection. `save` is its verb.
_Avoid_: attachment, session, state, assigns; `Attached` (fabrika/'s today's name)

**Gateway**:
The front door every client connects to; it admits or refuses each one. It is a process, so one start of it has a
pid. A private local socket that calls the runtime's objects directly, with a token and no hello, is no gateway, and
neither one is called a door.
_Avoid_: door, server, proxy, broker; door, `DoorService` and `door:` (fabrika/'s today's names); `Binding.door`
(fabrika/'s today's name for the gateway's pid); control door (fabrika/'s today's name for its control socket)

**Connect**:
A client opening a connection to the gateway; the client always connects, and the brain never calls out.
_Avoid_: dial, call, knock, link, join (Identity's and Rooms'); `dial` and `join` (fabrika/'s today's names)

**Disconnect**:
A client's connection to the gateway closing, from either end.
_Avoid_: leave (Identity's and Rooms'), part, quit; `leave` (fabrika/'s today's name)

**Presence**:
Whether a person or agent is online, away or offline, read from their clients' connections at the gateway. Away means
the connection went quiet, never that the person stepped away; a check that fails reads as away. A room shows its
members' presence and does not own it.
_Avoid_: status, online state, idle, unknown, passkey proof (Identity's); `Connections` (fabrika/'s today's name for the
service that reads it), `unknown` (fabrika/'s today's name for a failed check, which reads as away)

**Ping**:
The check that a connection is still alive: the client sends it at the interval the gateway named, and a ping with no pong by the next one stalls the connection.
_Avoid_: heartbeat, keepalive, beat; `beat` (fabrika/'s today's name)

**Pong**:
The gateway's fixed answer to a ping, which the platform sends while the object sleeps; only its exact text counts, and a chain never reads it.
_Avoid_: ack, echo, heartbeat reply

**Connect wait**:
How long `connect` waits for the gateway's challenge, and then again for its answer, before it fails as stalled: 10 seconds unless the app provides its own `ConnectWait`. Each wait starts when its read starts, so the app's own `make` never counts against it.
_Avoid_: connect timeout, handshake timeout, deadline

**Stalled**:
A connection whose gateway stopped answering: no pong by the next ping, or no challenge or answer within the connect wait. The client closes it with the refusal close code, and never connects again by itself.
_Avoid_: timeout, dead, hung, reconnect (Window's: a window opening a new connection)

**Relay**:
Passing frames along for two places that cannot reach each other directly.
_Avoid_: proxy, bounce, tunnel

**Signal**:
One setup message two connections swap, through the gateway, before a direct socket opens between them.
_Avoid_: offer, negotiation, handshake

**Hello**:
The first thing a client sends on a new connection: its versions, its features, and the app's own sign-in proof, which Transport carries and never reads.
_Avoid_: handshake, initialize, greeting; `Handshake` and `initialize` (fabrika/'s today's names, whose signature
checks are Identity's sign-in)

**Challenge**:
The gateway's first frame on a new connection, the app's one-time value that the client's hello answers. Transport carries it and never reads it.
_Avoid_: nonce, greeting, banner; `nonce` (fabrika/'s today's name, made and spent by the gateway, which is Identity's
work)

**Answer**:
What the gateway says back to a hello: the version it picked, the ping interval and the app's own answer (admitted, waiting, refused), which Transport carries whole.
_Avoid_: welcome, reply, response, result; `CheckedHello` (fabrika/'s today's name). fabrika/'s route `Answer` is a
call's answer (Program's)

**Protocol version**:
A whole number, 1 or more, naming one version of what the two ends speak; the gateway picks the highest one both list.
_Avoid_: revision, protocol id, level

**Refusal close code**:
The close code 4000, with which the client closes a connection when Transport itself refuses it, a frame that does not fit or no shared version, or when it stalled; the reason is the error's name. It sits in the range of 3000 to 4999 that a client may send, since a browser's `WebSocket.close` refuses any other code but 1000.
_Avoid_: 1002, protocol error code

**Close origin**:
Who started the end of a connection: the app's handler (`close`), a handler that failed or died, the client's own close, or the platform's error event. The `closed` span writes it as `kalfa.transport.close.origin` (`app`, `failure`, `client` or `error`), beside the close code the connection ended with as `kalfa.transport.close.code`.
_Avoid_: close reason, close cause, close source

**Feature**:
One optional thing a client says in its hello that it can do.
_Avoid_: capability, has, extension; `has` (fabrika/'s today's name)

**Format**:
How a value becomes a frame and back; JSON-RPC 2.0 is the one Transport ships.
_Avoid_: serialization, codec, encoding

**Frame**:
One piece of text on a socket, holding one JSON-RPC message.
_Avoid_: message, packet, letter

**Rate limit**:
How many calls one signed-in key may make through the gateway in one time window. A call over it is refused with
how long to wait. It guards the gateway and knows nothing of programs or cost.
_Avoid_: throttle, budget, quota (Program's)
