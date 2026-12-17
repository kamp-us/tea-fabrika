# When the child asks, can anyone still answer?

Start with [settle.fab](./settle.fab), which calls [land.fab](./land.fab). In this example the reviewer's
third request for changes makes land ask a person for a fix. Only settle is named at the prompt.

```text
from . use settle
settle --ticket 7 --builder @forge --reviewer @scout as footer
@footer fix --notes "Use /support."
```

The [trace](./nested.txt) changes one line in the outer file. All three files pass the prototype checker.

| Line in settle | What the person can send | Where it arrives |
| --- | --- | --- |
| `inputs fix t7.fix` | `fix` | The waiting builder |
| Line deleted | No answer to this question | The child still waits |
| `inputs repair t7.fix` | `repair` | The same builder |

A person can stop the flow. [A script's private steps](https://github.com/kamp-us/tea-fabrika/blob/main/.kalfa/decisions/0125-a-name-started-in-a-room-is-open-and-what-a-script-started-is-closed.md)
cannot take answers from outside it. In the third case, offering the inner name on a ticket would invite a reply
that the caller refuses.

## What ran

Run `node nested.mjs` in this directory with workspace dependencies installed. The [script](./nested.mjs)
uses the earlier checker and the real input and event handlers from that prototype. It supplies three
review events and follows the forwarded input by hand. The extra lookup for a path to `t7.fix` is a suggestion
for one example. No production checker implements it.

The experiment assumes that a fix is the intended answer to this particular question. It does not decide how
a direct `-> ?` names the inputs that answer it, how to show a question on a chosen ticket, or how to check
permissions and the question id through several layers. It cannot show whether an outside program will reply.
