# Report through Diagnostics

Make a handler tell a person, or an agent, what is wrong and how to fix it.

1. Declare each code once, as `Diagnostic.make("<root name>/<code>", { explain })`. The part before the slash is the
   subcommand's root name. List every code in `Subcommand.make`'s `diagnostics`, so `kalfa` can print a code's long
   text on request.
2. In the handler, call `Diagnostics.report(code, { severity, message, place, hint })`. A `message` says what is wrong
   at that place, and a `hint` says what to do. [Diagnostics' README](https://www.npmjs.com/package/@kalfa/diagnostics)
   says how to write both so an agent can act on them.
3. Do not print the report yourself. `kalfa` gives the handler a `Diagnostics` service that writes each report to
   standard error as one line, and counts the errors for the exit code.

An error report makes the run end 1. A warning alone ends 0. What the handler prints through `Console` goes to standard
output as it is.

The example in [Export a subcommand](./export-a-subcommand.md) reports one error this way.
