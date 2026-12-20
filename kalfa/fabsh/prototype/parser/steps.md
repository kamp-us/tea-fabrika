# What if a step looked like code?

A follow-up experiment to [the parser answer](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883136281). The [decision](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883454407) chose parentheses. Run `node kalfa/fabsh/prototype/parser/steps.mjs` with Node 26.13.0. Open [the scratchpad](./steps.html) locally to try an edit. It uses a snapshot of the trial reader and sample declarations.

```fab
schedule --step (land --ticket 7 --notes "wait for review") as nightly
schedule --note "land --ticket 7" as nightly
tracker --provider (github_issues --repo kamp-us/tea-fabrika)
tracker --provider @board
```

A pair of parentheses encloses one unnamed start. The reader knows where the inner call ends before it knows anything about schedule. The declaration still checks whether a step belongs there. Checking starts no work. A schedule can start the child later. Tracker can start its provider immediately or borrow a running actor. The caller owns that timing. Do not execute the step to obtain its output. Do not evaluate a string in a step field as an alternative spelling.

## Alternatives

- **Parentheses.** My pick, 85% confidence. They are already rejected in bare argument values. Quotes stay available for the child's own text. A person coming from [fish command substitution](https://fishshell.com/docs/current/language.html#command-substitution) may expect the result of running the inner command. Show a preview such as “Schedule will start land when due”. In a shell invoking exec, quote the whole submitted line for the outer shell.
- **Square brackets.** [Factor quotations](https://docs.factorcode.org/content/article-quotations.html) are code passed as a value. The meaning fits. The reader previously accepted `land --notes [draft]`. The new form changes that value from text into a step, and the declaration refuses it.
- **Braces.** The grammar can tell a step argument from a field map and a role binding. In `schedule --step {watch_request --request 41 with { changes: @sandbox }}` both closing braces look the same. That is a reading cost, not a parser conflict.

The old quoted step requires re-entering the grammar on decoded text. A structured step reuses the same tokens and offsets recursively. No second string or offset translation is needed for it. Test a literal closing mark in quoted text, nested providers, role bindings, the outer alias and a repeated bad ticket after an emoji. The first scanner reserved parentheses everywhere and broke `from /public/v(2) use land`. The revised scanner opens only at a token boundary and only recognizes a closing parenthesis within an open group. All three trials preserve this path.

## Why call it a step literal?

The [step literal decision](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883476915) separates the value from its spelling. A step can be handed to a caller before anything starts. A schedule can use one step on two nights. There is one description and two child identities. A third due time can pass while a child is still running and start nothing. A caller with a revoked grant cannot rely on a step as permission.

[Elixir quote](https://hexdocs.pm/elixir/quote-and-unquote.html) returns a representation of an expression. [C# expression trees](https://learn.microsoft.com/en-us/dotnet/csharp/advanced-topics/expression-trees/) can represent a lambda as inspectable data. Fabsh only needs one checked start in this position. Neither a general function nor a choice to defer name lookup follows from the parentheses.

## Limits

The alternatives are separate switches for experiments only. The default reader takes parentheses and the sample checker rejects the former quoted form. The prototype caps nesting at 64 to bound recursion. That number is a test choice. Keep quoted text as a negative test for a Step field. Retain tests for source locations and errors inside nested calls. The toy declarations omit required fields, defaults, live actors and program resolution. Nothing runs. The comparison does not cover all paths, parser recovery, multiline steps, limits on nesting or user comprehension.
