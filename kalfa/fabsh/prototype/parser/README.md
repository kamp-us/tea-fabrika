# One reader for the prompt, exec and scripts

Throwaway experiments for [How does fabsh parse and normalize a line before checking it?](https://github.com/kamp-us/tea-fabrika/issues/3774). Use this branch only for the study. Nothing starts a real program, agent, paid turn or GitHub operation.

Open [imports.html](./imports.html) locally. Remove the release input, look up land, log in again, then switch to Noor. The actual script is in the page. The right column shows what dropping a failed import would do. Compare the [waiting](./flows/ready_for_me.fab) and [automatic](./flows/hands_off.fab) versions. Both come from [the shared controls experiment](https://github.com/kamp-us/tea-fabrika/tree/0e64e14f59538f87e427f7cb941c0a4e49c15955/kalfa/fabsh/prototype/flows), including the three other fixtures. The browser has a snapshot of the same reader and needs no server.

From the repo root, Node 26.13.0 is enough for the main trial.

```sh
node kalfa/fabsh/prototype/parser/try.mjs
```

The [original mismatch](https://github.com/kamp-us/tea-fabrika/issues/3774) and [original workflow checker](https://github.com/kamp-us/tea-fabrika/blob/0e64e14f59538f87e427f7cb941c0a4e49c15955/kalfa/fabsh/prototype/flows/README.md#check-the-examples) have their own pinned commands. Both were rerun. The prompt reader gave schedule a step. The old script reader gave it two arguments, step and ticket. Both workflows passed the original checker. Removing only the release forwarding made it report `question-without-answer`.

## What ran here

- [Recursive descent](./reader.mjs) reads tokens with a cursor. Each function consumes one grammatical form. A separate pass expands grouped imports and supplies the missing dot. It keeps original tokens with the normalized forms. [The trial](./try.mjs) compares 33 single lines in all three modes, including malformed lines. It compares normalized nodes and sample checked results and reconstructs every source from token ranges. A second pass tries every prefix of these lines and three files, including prefixes ending midway through an escape or a surrogate pair. All 4,247 reconstructed exactly and their diagnostic ranges stayed within bounds. This checks coverage, not the correctness of every interpretation.
- [Peggy](./peggy/README.md) and [Lark](./alternative/README.md) each parse a subset independently. Both find the second fallback at offset 84 in their multiline example. Lark's whitespace rule admits a missing gap. Peggy can require the gap, but the first version of its ordered choices accepts an unfinished `use` as a call. Both errors are fixable. In the handwritten reader, `use` can only be an import or requirement. A partial `@t7:` supplies the same event expectation for a private error and two different lists of possible completions. Changing the declaration changes only the list. Neither a post nor quoted text supplies that expectation.
- The source survives quoted values. A boundary in decoded text maps to a boundary in the original document, including the end. A nested parse composes the maps. Try the repeated `nope` after escaped quotes and an emoji. A search would highlight the first occurrence. Adding the start offset would miss two backslashes. The reader finds the second occurrence, at column 52 in UTF-16 units. An editor can highlight the actual range instead of padding with 51 spaces.
- The [handoff](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7882742999) removes row 7 completely. The unresolved question now spans offsets 752 through 769, at row 24, column 24. Deleting only the words and leaving a blank row would give row 25. In all three modes a fresh call checks the entire selected file, including the other questions and cap fallbacks. The experiment then changes the fix cap from two to four, stops on exhaustion and routes approval straight to Delivery. This second policy uses the same four programs.
- The fixtures use an example caller's qualified program and version for help and deps, preserve an explicit mapping against an empty input, and forward a repair through an outer script. Compare the two watch calls. A local binding follows one call into its child. Its sibling still needs the project actor. The lookup, role, ticket, duration, answer and declaration checks are small models. The schedule example uses a toy land declaration with just a ticket and optional notes. The real landing workflow also needs its agents.

## Reading the grammar

This is the common subset of the trials, with the additional file forms of the handwritten reader. Brackets mark an optional part, braces a repetition, and quoted punctuation stands for itself. The runnable reader supplies the exact trial choices. Names, escapes and spacing beyond the ticket examples remain experiments.

```text
submission = line EOF
file       = { line newline } [line] EOF
line       = post | quiet | import | requirement | declaration | word | input | edge | start | empty
post       = "#" rest
quiet      = "//" rest
import     = ["from" room] "use" name {"," name}
requirement= "use" actor
start      = program {argument} ["with" "{" binding {"," binding} "}"] ["as" name]
argument   = "--" name gap (quoted | actor | variable | bare)
binding    = name ":" actor
input      = actor name {argument}
edge       = event "->" target ["max" count ["per" event] [newline] "then" "->" target]
event      = actor ":" name
target     = "?" "->" inputName | inputName [mapping] | name "!" | name [mapping]
inputName  = actor "." name
mapping    = "{" pair {"," pair} "}"
pair       = name ":" name
word       = "ps" | "exit" | "summon" start | ("pause" | "resume") actor
           | ("kill" | "stop") actor ["--yes"] | "stop" "--request" name
declaration= "args" argSpec { [newline] argSpec }
           | "inputs" forwarding { [newline] forwarding }
           | "outputs" ending { [newline] ending }
argSpec    = "--" name [program "." name]
forwarding = name name "." name
ending     = name "{" [name {"," name}] "}"
```

Read the first nonblank characters to distinguish a post or a whole-line comment. At a declaration or a cap the reader can consume a continuation when the following tokens fit it. The entry rule limits which forms are legal. A quoted child uses the start rule with no name. The examples keep separate nodes for an input, an edge and a start. They leave text unexpanded and keep explicit fields and each choice of actor at the point of use. The normalized form is for checking. It makes no claim about equality of accepted runs or hashing.

## What this cannot tell us

The [prior art](../../../../.kalfa/research/fabsh-parser-prior-art.md) compares other readers. This is a small data experiment. It uses no actual prompt, exec transport, private account, filesystem authority or actor. The browser models successful and refused lookups. The Node trial shares code across entry modes by design. It checks sample declarations and direct question forwarding, not a complete type system, a running flow, the full argument vocabulary, every permission, cycle, recovery path or provider contract. The archived checker ran separately. The generated parsers have different coverage. No timing comparison or user study establishes a winner.
