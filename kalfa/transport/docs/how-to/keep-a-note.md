# How to keep a note on a connection

A note is the small value your app keeps with one connection: who signed in, what they last saw. It lives in the
socket's attachment, so it lives through the object sleeping, and it ends with the connection. The object's memory does not: a
field of your class, or a value your gateway's Layer built, is gone once the object sleeps.

## Give the note a schema

Pass the schema as `note`. A connection then reads and saves values of that schema:

```ts
const Seen = Schema.Struct({ user: Schema.String, last: Schema.Int });

const handlers = serve({
  note: Seen,
  open: (connection) => connection.save({ user: "ada", last: 0 }),
  frame: (connection, text) =>
    Effect.gen(function* () {
      const note = yield* connection.note; // Option<{ user, last }>
      if (Option.isNone(note)) return;
      yield* connection.save({ ...note.value, last: note.value.last + 1 });
      yield* connection.send(`${note.value.user}: ${text}`);
    }),
});
```

`note` is `Option.none()` until the first `save`. Leave `note` out of `serve` for a connection with no note.

## Handle a note that cannot be kept

`save` and `note` fail with a `NoteError`. The connection stays open, and the note saved before stays:

| `reason` | When                                                                                         |
| -------- | -------------------------------------------------------------------------------------------- |
| `encode` | The value does not fit the note's schema.                                                    |
| `write`  | The platform refuses the attachment: above 16,384 bytes of JSON, or a value it cannot clone. |
| `decode` | A saved note the schema no longer reads, such as after you changed the schema.               |

```ts
yield *
  connection
    .save(note)
    .pipe(
      Effect.catchTag("NoteError", (error) =>
        error.reason === "write"
          ? connection.close(CloseCode.make(4001), CloseReason.make("note too large"))
          : Effect.die(error),
      ),
    );
```

A failure you leave unhandled closes the connection with 1011, as any failing handler does.

The cause of a `NoteError` is hidden in a `Redacted`, since the platform's error can quote the note. Read it on purpose
with `Redacted.value(error.cause)`, and never log it whole.

## Keep the note small

The frame count shares the attachment with the note. A note that fills the attachment leaves no room when the count
gains a digit, and then the frame is not handled and the connection closes with 1011. Keep notes well under the limit:
an id and a few numbers, not a history.
