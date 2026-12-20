# One reader for the prompt, exec and scripts

Throwaway experiments for [How does fabsh parse and normalize a line before checking it?](https://github.com/kamp-us/tea-fabrika/issues/3774). Use this branch only for the study. Only the [agent completion study](./completion.md) runs a local Kalfa program on a memory journal. No trial here starts an agent, paid turn, shared flow or GitHub operation.

Open [the Tab playground](./complete.html) to compare Ada and Scout. Run `node ask.mjs` and `node replay.mjs` in this directory after a workspace install. These trials share the cursor query and show what happens to a saved answer on restart.

The [cursor and JavaScript trials](./embedding.md) compare what each reader knows as you type, pass checked steps between JavaScript and fabsh and measure the cost of rereading. The JS spelling is experimental.

Open [the step literal playground](./steps.html) and run `node kalfa/fabsh/prototype/parser/steps.mjs`. [The new comparison](./steps.md) follows the [step literal ruling](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883476915). Only parentheses are the chosen syntax. Older quoted examples in the historical trials show the earlier design.

Open **Imports** in [the playground](./steps.html). Start with `from . use land`. Switch the same line between prompt, exec and script. The dot belongs to the room of the submitted line or the script file. **Two names** shows the two imports in order. **Required actor** starts in script mode. Switch back to prompt and the same line fails.

Open [imports.html](./imports.html) locally. Remove the release input, look up land, log in again, then switch to Noor. The actual script is in the page. The right column shows what dropping a failed import would do. Compare the [waiting](./flows/ready_for_me.fab) and [automatic](./flows/hands_off.fab) versions. Both come from [the shared controls experiment](https://github.com/kamp-us/tea-fabrika/tree/0e64e14f59538f87e427f7cb941c0a4e49c15955/kalfa/fabsh/prototype/flows), including the three other fixtures. The browser has a snapshot of the same reader and needs no server.

From the repo root, Node 26.13.0 is enough for the main trial.

```sh
node kalfa/fabsh/prototype/parser/try.mjs
node kalfa/fabsh/prototype/parser/imports.mjs
node kalfa/fabsh/prototype/parser/cursor.mjs
node kalfa/fabsh/prototype/parser/embed.mjs
```

The [original mismatch](https://github.com/kamp-us/tea-fabrika/issues/3774) and [original workflow checker](https://github.com/kamp-us/tea-fabrika/blob/0e64e14f59538f87e427f7cb941c0a4e49c15955/kalfa/fabsh/prototype/flows/README.md#check-the-examples) have their own pinned commands. Both were rerun. The prompt reader gave schedule a step. The old script reader gave it two arguments, step and ticket. Both workflows passed the original checker. Removing only the release forwarding made it report `question-without-answer`.

## What the first word buys us

[Every import names a room](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883588667). The extra `from . ` costs seven characters. In return, `use github` can never start importing a program just because someone forgot the actor's `@`. A script can explain both choices. The prompt can only offer an import. No guess changes the submitted line.

The [import cases](./imports.mjs) start with a missing room, then a name after `from . use `, then another after a comma. In a script, `use ` expects an actor. A post, quoted value or quiet line can contain any of these words. After a malformed import between two good lines, the reader reports the bad line and keeps both neighbors for the editor. Any error still blocks the file.

One failure survived the first edit. After `inputs fix t7.fix`, the next line `from /public/v.2 use land` looked like another input because the path had a dot. The declaration now yields to the new line's leading word. This also stops a bad `use` line from being absorbed into the declaration.

## What ran here

- [Recursive descent](./reader.mjs) reads tokens with a cursor. Each function consumes one grammatical form. A separate pass expands grouped imports. The room always comes from the original tokens. It keeps original tokens with the normalized forms. [The trial](./try.mjs) compares 39 single lines in all three modes, including malformed lines. It compares normalized nodes and sample checked results and reconstructs every source from token ranges. A second pass tries every prefix of these lines and three files, including prefixes ending midway through an escape or a surrogate pair. All 4,439 reconstructed exactly and their diagnostic ranges stayed within bounds. This checks coverage, not the correctness of every interpretation.
- [Peggy](./peggy/README.md) and [Lark](./alternative/README.md) each parse a subset independently. Both find the second fallback at offset 84 in their multiline example. Lark's whitespace rule admits a missing gap. Peggy can require the gap, but the first version of its ordered choices accepted an unfinished `use` as a call. Both generated grammars now keep `use` and `from` out of that fallback. A partial `@t7:` supplies the same event expectation for a private error and two different lists of possible completions. Changing the declaration changes only the list. Neither a post nor quoted text supplies that expectation.
- Each nested step uses the original source. In `schedule --step (land --notes "nope 🌿" --ticket nope) as nightly` the error points at the second occurrence, column 50 in UTF-16 units. The reader never reparses a string. The first occurrence stays text. The former spelling now fails in a Step field. A text field keeps the quoted words.
- The [handoff](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7882742999) removes row 7 completely. The unresolved question now spans offsets 752 through 769, at row 24, column 24. Deleting only the words and leaving a blank row would give row 25. In all three modes a fresh call checks the entire selected file, including the other questions and cap fallbacks. The experiment then changes the fix cap from two to four, stops on exhaustion and routes approval straight to Delivery. This second policy uses the same four programs.
- The fixtures use an example caller's qualified program and version for help and deps, preserve an explicit mapping against an empty input, and forward a repair through an outer script. Compare the two watch calls. A local binding follows one call into its child. Its sibling still needs the project actor. The lookup, role, ticket, duration, answer and declaration checks are small models. The schedule example uses a toy land declaration with just a ticket and optional notes. The real landing workflow also needs its agents.

## Private replies and a first lesson

[Study and sources](../../../../.kalfa/research/fabsh-learning-by-doing.md) · [Lesson source](./project/.kalfa/etc/onboarding.fab) · [First-day question](https://github.com/kamp-us/tea-fabrika/issues/3779)

In the sample project, [start.fab](./project/.kalfa/etc/start.fab) and [onboarding.fab](./project/.kalfa/etc/onboarding.fab) live together under `.kalfa/etc/`. The [project tree](https://github.com/kamp-us/tea-fabrika/issues/3725#issuecomment-7833320642) shows that folder as `/etc/`. Only the start file supplies the root program’s list at deploy. The other file is an ordinary lesson. A reader with access can try `from /etc use onboarding` and then `onboarding as practice` in the exercise room. The example guide is simulated separately.

Open [the interactive lesson](./lesson.html) locally. Post to the simulated guide. Press Tab in practice, fix the title and try posting `# @practice release` before answering. Reconnect and release. Replay the answer. The page embeds a copy of the reader and the lesson file. It models the two steps and their questions in JavaScript. It does not execute a flow.

Run these from the repo root with Node 26.13.0 and Python 3. The last command also needs Git, tar and the historical checker commit. Fetch it first if missing.

```sh
node kalfa/fabsh/prototype/parser/reply.mjs
node kalfa/fabsh/prototype/parser/welcome.mjs
git fetch origin 8a6cd7c877adb1577a788a178e5874c2f0140ff5
python3 kalfa/fabsh/prototype/parser/repairs.py
```

The reply trial compares save and launch, an exact earlier copy, an unknown earlier name, a renamed destination, a lost read permission and a delayed result after two saves. The room trial compares shared work, child rooms that follow parent access and children with their own access. It models a repeated request and an owner changing the lesson between two starts. The Python trial unpacks the archived checker into a temporary folder and supplies declarations for the two practice programs. It asserts the outcomes for the lesson and nine real workflow variations. It never runs the steps.

## Reading the grammar

This is the current handwritten trial grammar. Brackets mark an optional part, braces a repetition, and quoted punctuation stands for itself. The runnable reader supplies the exact trial choices. Names, escapes and spacing beyond the ticket examples remain experiments.

```text
submission = line EOF
file       = { scriptLine newline } [scriptLine] EOF
scriptLine = line | requirement | declaration
line       = post | quiet | import | word | input | edge | start | empty
post       = "#" rest
quiet      = "//" rest
import     = "from" room "use" name {"," name}
requirement= "use" actor
start      = program {argument} ["with" "{" binding {"," binding} "}"] ["as" name]
argument   = "--" name gap (stepLiteral | quoted | actor | variable | bare)
stepLiteral= "(" program {argument} ["with" "{" binding {"," binding} "}"] ")"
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

Read the first nonblank characters to distinguish a post or a whole-line comment. At a declaration or a cap the reader can consume a continuation when the following tokens fit it. The entry rule limits which forms are legal. A step literal uses the start rule with no name. The examples keep separate nodes for an input, an edge and a start. They leave text unexpanded and keep explicit fields and each choice of actor at the point of use. The normalized form is for checking. It makes no claim about equality of accepted runs or hashing.

## What this cannot tell us

The [prior art](../../../../.kalfa/research/fabsh-parser-prior-art.md) compares other readers. This is a small data experiment. It uses no actual prompt, exec transport, private account, filesystem authority or actor. The browser models successful and refused lookups. The Node trial shares code across entry modes by design. It checks sample declarations and direct question forwarding, not a complete type system, a running flow, the full argument vocabulary, every permission, cycle, recovery path or provider contract. The archived checker ran separately. The generated parsers have different coverage. The local timings cover one reader. No speed comparison or user study establishes a winner.
