# read-wire: log

## The guess, before any run

Three wirings (plain, `read-fail`, the mended one of `study/reads`) behind a copy of `door-rpc/serve.ts`.

1. **A declared failure.** Reaches upstream's typed client as its class on all three wirings at run time. On the plain
   wiring only the type stops the author.
2. **One field too many.** Upstream's encoding at the door cuts it on all three wirings. So the mend is not needed for
   this behind such a door. The same for a failure with one field too many.
3. **A wrong type.** Upstream refuses it on all three, as a defect. But on the two wirings with no check the text of
   the defect holds the wrong value itself, so the refusal leaks what it refused. The mended wiring dies earlier, and
   its text goes out by the same road.
4. **A thrown bug.** The text reaches the caller on all three, and the same for an input. One mend at the door, under 10 lines,
   covers all of it. The kernel is the wrong place, since the host wants the text for its log.
5. **Time.** 10,000 rows through the door cost far more than the 3.45 ms of the mend: I say 15 to 40 ms, and the mended wiring
   adds 3 to 5 ms, 10 to 25 percent.
6. **The place.** The door, once, for callers over a wire. A caller in the same process (`process.view`) has no check
   there. The wiring's check is only for that caller.

What would prove me wrong: an extra field or a wrong value that gets out through the door on the plain wiring; a
declared failure that comes as a defect; a mend of the leak that also hides a declared failure or `StepRefused`.
