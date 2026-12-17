# How to carry a trace across a socket

`encodeTraced` and `decodeTraced` work like `encode` and `decode`, for a `Traced` value: a value with
`trace: Option<Tracer.ExternalSpan>`. The trace crosses as the W3C `traceparent`, so the receiver's span joins the
sender's trace.

## Send each value with its span

Wrap each value with the span it is sent from, then encode it with `encodeTraced`:

```ts
const Job = Schema.Struct({ name: Schema.String });

// The sender: each value carries the span it was sent from.
const traced = (job: typeof Job.Type): Effect.Effect<Traced<typeof Job.Type>> =>
  Effect.map(Effect.currentSpan.pipe(Effect.option), (span) => ({
    value: job,
    trace: Option.map(span, ({ traceId, spanId, sampled }) =>
      Tracer.externalSpan({ traceId, spanId, sampled }),
    ),
  }));
```

```ts
const send = Stream.make({ name: "build" }).pipe(
  Stream.mapEffect(traced),
  Transport.encodeTraced(Job),
  Transport.socket,
  Stream.runDrain,
  Effect.withSpan("job.send"),
  Effect.provideService(Socket.Socket, left),
);
```

## Run the receiver's work under it

Read with `decodeTraced`, and make the receiver's span a child of the trace that came:

```ts
// The receiver: each value runs under a span whose parent is the sender's.
const handle = ({ value, trace }: Traced<typeof Job.Type>) =>
  Effect.log("ran", value.name).pipe(
    Effect.withSpan("job.run"),
    Option.isSome(trace) ? Effect.withParentSpan(trace.value) : (effect) => effect,
  );
```

```ts
const read = Stream.never.pipe(
  Transport.socket,
  Transport.decodeTraced(Job),
  Stream.take(1),
  Stream.runForEach(handle),
  Effect.provideService(Socket.Socket, right),
);
```

- A frame with a broken `traceparent` gives a value with no trace, never an error.
- A W3C `tracestate` crosses too. It is kept in the span's `annotations` under the `TraceState` key.
- Plain `encode` writes no trace, and plain `decode` drops one.

The gateway does this for you: each frame's `transport.serve` span is a child of the frame's own trace. See
[spans](../reference/spans.md).
