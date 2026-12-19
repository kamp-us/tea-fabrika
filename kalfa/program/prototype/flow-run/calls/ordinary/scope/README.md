# How far do local names and ordinary arrows get us?

The same [child](record_change.fab) can receive observations from two different sources.
[The parent](observe.fab) chooses the source. The child has no actor argument.
Only its inputs have to reach the parent. This also works across three nested scripts.

This is a throwaway test on the [earlier prototype](https://github.com/kamp-us/tea-fabrika/tree/8bfa1ebdbe4eafd083eee6eddac0ac28f5358941/kalfa/program/prototype/flow-run).
It changes no compiler code. The program names are examples. The test isolates the read
side of [ChangeRequests](https://github.com/kamp-us/tea-fabrika/issues/3512#issuecomment-7729177149).
The publisher does not need to know which code host the project uses.

## Run it

From the repo root with Node 26.13.0 and the workspace dependencies installed, run

```sh
cd kalfa/program/prototype/flow-run/calls/ordinary/scope
node --test scope.test.mjs ../binding/binding.test.mjs ../binding/connections.test.mjs
```

The [ten tests](scope.test.mjs) add these cases to the seventeen earlier ones.

- **Local choice.** One parent starts a listener step as `changes`. Another starts a local
  implementation under the same name. Compare both checked graphs. The child gets the
  same inputs. An extra input on the listener is harmless. An extra event needs a line.
  The two steps here are owned fixtures. A project listener must remain shared.
- **Already running.** The [Tracker experiment](../binding/README.md) can attach a step to
  an existing actor. In the test, bind its `issues` step to two different ids in two
  copies of the script. Exchange their answers about the same ticket. Each refuses the
  other actor's answer. Trying to restore the first connection with the second binding
  fails. Stopping one leaves both providers up. The two copies test isolation. The
  [project policy](https://github.com/kamp-us/tea-fabrika/issues/3511#issuecomment-7863881473)
  still chooses a single provider for ticket sync. The argument spelling is experimental.
- **Name lookup.** Add `use @changes` to the innermost script. Even with a step called
  `changes` in the outer script the project must supply that name. The prototype
  propagates the need, but the name alone is insufficient for an arrow. This version
  reports `unknown-step` until the actual process is represented as a step.
- **A field the caller needs the receiver to take.** With `@start: ready -> @changes.watch`,
  a broken `watch {}` passes. The send drops the entire request. Add `{ request: request }`.
  Now the checker refuses it. The same test works on Tracker's `apply` input with
  `{ update: update }`. The ordinary checker catches a clock, a missing request on an
  observation and a branch in place of a commit.
- **Limits.** The arrow check accepts a listener that ends on its first observation.
  The [existing binding check](../binding/bind.mjs) separately checks lifetime. Returning
  observations to the same opaque step that requested the watch also creates a possible
  uncapped loop. The example has a separate source and sink with no route back.

## What the examples leave open

The watch examples compile declarations. The Tracker simulations exercise routing with
in-memory actors. No GitHub delivery, Git write, permission enforcement or paid turn ran.
A field can reach a handler that ignores it. A real shared listener must install the
return path before the first answer, check access and identify the exact watch. A change
request number alone cannot distinguish two watches on that request. The first observation
can describe an old head. Only [the saved work and writer's record](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865193644)
can tie a new push to a particular fix.

A local actor name binds arrows in its own flow. A [nested flow](https://github.com/kamp-us/tea-fabrika/issues/3494#issuecomment-7670136886)
looks in its own steps and then at the project. Looking up the nearest ancestor's binding
would change that rule. A useful test for any such proposal is to add an unrelated step
called `changes` to an intermediate script and see whether that silently redirects work.
