---
summary: Which defaults a flow can supply, what passing a step means and when a project needs a shared answer.
---

# Can flows carry the values?

A pack can offer the same builder to two flows. In [try_once](https://github.com/kamp-us/tea-fabrika/blob/c010947b034f817e513d03c63c55c94dc6bab7a3/kalfa/program/prototype/flow-run/calls/ordinary/try_once.fab)
the first stuck turn ends the flow. In [land](../guidelines/programs/fabsh.md#the-land-script) the first stuck turn
gets a retry. The difference lives in the arrows. A preset for a builder's arguments alone cannot express it.

## What the caller can already choose

These excerpts from the [argument decision](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606)
illustrate two separate scripts. Both pass the resulting duration into the same builder.

```fab
// One flow offers its caller a default.
args --reviewMaxAge = 5min
```

```fab
// Another asks for a project value when the caller leaves it out.
use @config
args --reviewMaxAge = @config.reviewMaxAge
```

An explicit argument skips the read. A declared actor still has to be available and compatible.
Neither choice needs a new line in the [pack's main file](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7896643450).

- A script can take a ticket later. It can supply some arguments and pass the rest on. Calling the script
  [starts a flow](https://github.com/kamp-us/tea-fabrika/issues/3745#issuecomment-7865193644) with its own identity and lifetime.
- A [step literal](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883476915) describes one checked
  start. The planned [schedule](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642) can take
  `--step (catch_up)` and start a fresh child each time. A required argument left open for another caller would need
  a new rule. A declared default already handles omission.

## Where a shared value matters

[Two people can edit their own copies of land](https://github.com/kamp-us/tea-fabrika/issues/3777#issuecomment-7882606673).
The next call in the same prompt sees the edit. Each accepted job recovers its own choices after a restart.

Now both scripts want the same project default without editing either copy. The [first run](https://github.com/kamp-us/tea-fabrika/issues/3775#issuecomment-7884607606)
requires a running provider to pick up an approved change. Suppose it saves two minutes for Ada, loses the reply,
then receives a five-minute default. With permission still in place, Ada's retry gets two minutes. Noor's new request
gets five. Two identical literals cannot deliver that behavior. Removing pack ownership would still leave the project
responsible for validating and activating a value and the provider responsible for saving each answer.

## Other systems

- Nextflow [deprecated parameters on module imports](https://docs.seqera.io/nextflow/deprecations) in favor of
  explicit inputs. It still has [profiles](https://docs.seqera.io/nextflow/config#config-profiles) for execution environments.
- Elm separates [the names a module exposes](https://guide.elm-lang.org/webapps/modules.html) from
  [the values a program accepts at startup](https://guide.elm-lang.org/interop/flags.html).
- The Common Workflow Language separates [a process from a step that uses it](https://www.commonwl.org/v1.2/Workflow.html#WorkflowStep).
  It lets [a step input supply a default](https://www.commonwl.org/v1.2/Workflow.html#WorkflowStepInput).
  Its rule also covers null. Fabsh uses omission.

## Limits

This comparison leaves [pack ownership](https://github.com/kamp-us/tea-fabrika/issues/3793#issuecomment-7897027643)
open. It establishes no new syntax. No experiment ran for this note.
