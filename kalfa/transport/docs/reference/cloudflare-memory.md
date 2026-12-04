# The stand-in

`@kalfa/transport/cloudflare/memory` is a stand-in Durable Object for tests. It holds a gateway in memory as the
platform does, and sleeps when told.

```ts
import * as MemoryGateway from "@kalfa/transport/cloudflare/memory";
```

## `make(gateway)`

`(gateway: Layer<Gateway, never, Hibernation>) => Effect<MemoryGateway, never, Scope>`. Holds the gateway until the
scope ends. The gateway's Layer is built when the first event comes, and again after each `sleep`. Its `Hibernation`
is the stand-in's. It makes one span, `transport.upgrade`, as the Cloudflare Layer does.

## `MemoryGateway`

| Call                | Shape                                 | Does                                                                                              |
| ------------------- | ------------------------------------- | ------------------------------------------------------------------------------------------------- |
| `connect(options?)` | `Effect<Socket.Socket, never, Scope>` | One client connecting, as the app's route would call `upgrade(options)`. Gives the client's end.  |
| `stranger`          | `Effect<Socket.Socket, never, Scope>` | A socket accepted outside the gateway, with no tags and no attachment.                            |
| `accept(tags)`      | `Effect<Socket.Socket, never, Scope>` | A socket accepted outside the gateway with these raw platform tags. Tags it refuses make it die.  |
| `call(use)`         | `Effect<A, E, R>`                     | A call of the gateway outside any socket event, as an RPC method or an alarm makes, in this wake. |
| `sleep`             | `Effect<void>`                        | The object sleeps at once: the Layer and its memory are dropped. Sockets and attachments stay.    |
| `drop(socket)`      | `Effect<void>`                        | The platform reports the client's socket broken: the object gets an error event.                  |

The response `upgrade` gives in the stand-in is an empty `200`, since Node refuses a `101`.

## The platform's rules it keeps

The same laws run on the stand-in and on real workerd.

- The object sleeps only when told, with `sleep`, at once: the Layer and its memory are dropped, and its sockets stay
  open. Real workerd puts an object with only held sockets to sleep by itself, after about 10 idle seconds (it slept
  after 12 when measured).
- The auto-response lives outside the wake, so it holds through a sleep, as the platform's does. A message that is
  exactly the request text gets the response text at once, on every socket the object holds, a stranger's too, and
  makes no event: no Layer is built and no handler runs. Bytes, and any other text, are messages as before.
- A message is delivered as soon as the client writes it, even while an earlier call still runs: one call for each
  message, in the order written.
- An attachment is stored as a `structuredClone` of its encoded value, so a change after the write is not seen. A value
  read is a clone too. It is refused above 16,384 bytes of JSON text in UTF-8, or when it cannot be cloned: the socket
  throws, as the platform's does, and the value before stays.
- A null or undefined attachment reads back as missing.
- A socket is a new object for each event. The platform does not promise that (real workerd hands the same object to
  the events of one wake), so a gateway that keys on a socket's identity fails here.
- After a server `close`, `send` throws a `TypeError` and the attachment can still be read. The platform's close event
  comes in an event of its own, at any point after, with the server's code, no reason, and the attachment kept. A
  second `close` changes nothing.
- After a client close, one event comes, with the client's code and reason. A `close()` that answers it gives no second
  event.
- A socket is accepted with tags as workerd takes them, read in order. A repeat counts once, but any entry that comes
  once 10 distinct tags are held throws, a repeat too. Each tag is at most 256 bytes of UTF-8 (workerd's message says
  characters, and it counts bytes). A list it refuses throws, and no socket is accepted.
- `find(tag)` lists every socket accepted with the tag, in the order accepted, through every sleep, until its close or
  error event has run. A socket the server closed is still listed until then.
