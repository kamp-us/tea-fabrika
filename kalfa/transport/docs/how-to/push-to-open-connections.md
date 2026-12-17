# How to push to open connections

A push sends one value, as one frame, to the open connections you pick, from outside any handler: an RPC method the
rest of your app calls, an alarm, or a plain `fetch`. Use it when something changes on the server, such as a stream
that grows, and the pages that show it should hear at once.

You need the gateway mounted in your class, as in [How to mount the gateway](./mount-the-gateway.md).

## Tag a connection when it opens

A connection gets its tags at `upgrade`, once: the platform cannot change a socket's tags later. Give it the words you
will push by, such as the pane a page shows:

```ts
import { Gateway, Tag } from "@kalfa/transport/cloudflare";

fetch(request: Request) {
  const pane = Tag.make(`pane:${paneOf(request)}`); // route and check the request first
  return this.gateway.runPromise(Gateway.use((gateway) => gateway.upgrade({ tags: [pane] })));
}
```

- A connection takes at most 9 distinct tags. A repeat counts once. More than 9 makes `upgrade` die before any socket
  is accepted.
- A tag is 1 to 254 bytes of UTF-8. `Tag.make` throws on any other; decode outside text with
  `Schema.decodeUnknownEffect(Tag)`.

## Push from a method of the class

Call `push` from any method that runs outside a socket event. Give it a `Target`, the value's schema, and the value:

```ts
import { Gateway, Tag, Target } from "@kalfa/transport/cloudflare";

// Called by the rest of the app when a pane's output grows.
shown(pane: string, entry: typeof Shown.Type) {
  return this.gateway.runPromise(
    Gateway.use((gateway) => gateway.push(Target.cases.tag.make({ tag: Tag.make(`pane:${pane}`) }), Shown, entry)),
  );
}
```

- `Target.cases.tag.make({ tag })` picks every open connection carrying the tag.
- `Target.cases.connection.make({ id })` picks the one connection with that `ConnectionId`, such as the page that
  pressed a button. A connection that closed, or an id that never existed, reaches no one, and the push still succeeds.
- `push` asks the platform for the sockets every time, so it works after the object slept.

## Read the pushed value on the page

The frame is the notification `Transport.encode` writes, so a page reads it with `Transport.decode(Shown)` or
`Transport.decodeTraced(Shown)` on the stream it already reads. The frame carries the trace of the push's own span, so
the page's work can run under it, as in [How to carry a trace](./carry-a-trace.md).

## Handle a value that cannot be sent

`push` gives `Effect<void, FormatError>`. A value the schema refuses fails it with a `FormatError` of `value`, and no
frame is sent:

```ts
yield *
  gateway
    .push(to, Shown, entry)
    .pipe(
      Effect.catchTag("FormatError", () => Effect.logWarning("an entry did not fit its schema")),
    );
```

Nothing else fails a push. It skips a socket the gateway did not accept, a connection that is closing, and a socket
that is not the connection an id names, and it closes none of them. A send that throws is dropped, and the rest still
get the frame.

## If you read a socket's tags yourself

The gateway owns the platform's tags: it stores your tag as `t:<tag>` and the connection's id as `c:<id>`, so a tag of
yours never reaches a connection by its id. A class that calls `ctx.getTags(ws)` on a gateway socket sees these forms.
Tag your own sockets, the ones you accept outside the gateway, with words that start with neither prefix.
