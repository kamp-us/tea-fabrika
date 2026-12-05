# About hidden causes

A typed error often holds a cause: the error from a client it called, or the value that failed a check. Sometimes
that cause quotes a value that must stay private. A secret store's client may fail with an error that repeats what it
read. `Hidden.Cause` is the package's answer: keep the cause in memory for the code that needs it, and never write it
out.

## Where a cause leaks

An error does not stay where it was made. It is encoded to cross a socket, written to a log, saved in a trace, or
shown to a user. Each of those goes through a codec, and each codec writes whatever the schema tells it to. So the
safe place to hide a cause is the schema itself: if every outward codec writes the same fixed text, no caller has to
remember to scrub it.

## Why not `Schema.Redacted`

Effect has a `Redacted` type: a box whose printed form is `<redacted>`. Rendering a `Redacted` never shows its value.
It would seem enough to type the field as `Schema.Redacted`.

It is not. In Effect 4.2.0, `Schema.toCodecJson` of a `Schema.Redacted` writes the value it holds, in full. That is
the right choice for a password that must reach a server, and the wrong one for an error's cause. An error that
crossed a socket would carry its cause with it.

`Hidden.Cause` keeps the `Redacted` in memory and changes only what the outward codecs do. They write the fixed text
`<redacted>`, whatever the cause was, and they do not write a label either. The codec that stays in the process,
`Schema.toCodecIso`, keeps the cause, so an optic over the error does not lose it.

## Reading back gives nothing

A cause read back from JSON is an empty `Redacted`: `Redacted.value` gives `undefined`. This is on purpose. The value
never left the process, so the reader cannot have it, and pretending otherwise would invite code that trusts a cause
it does not hold. Any wire text other than `<redacted>` is refused, so a writer that leaked a cause is caught by the
reader.

## What the user sees instead

A hidden cause answers "what must not get out". It does not answer "what should the user see". That is a diagnostic's
job: a message that names the place and the kind of thing found, and a hint with the next step. An error can hold
both, a hidden cause for the code and a [carried diagnostic](../how-to/carry-a-diagnostic.md) for the person.

## What this page does not cover

The steps are in [Hide an error's cause](../how-to/hide-a-cause.md), and the codec table is in the
[reference](../reference/Hidden.md). This page cannot say how a later Effect version treats `Schema.Redacted`; the
claim above is checked against 4.2.0.
