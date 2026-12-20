# What Tab can see and what JavaScript can pass

Use one reader. Keep names and values out of the grammar until something needs to check them. These are small trials for [the parser answer](https://github.com/kamp-us/tea-fabrika/issues/3774#issuecomment-7883136281). The JS tag, timing results and the trial's nesting limit set no product requirements.

From this directory on Node 26.13.0, run the commands below. The browser version is [steps.html](./steps.html). Open it locally and choose Imports or JavaScript. It has no server or network dependency.

```sh
node cursor.mjs
node embed.mjs
node timing.mjs
```

## A valid name can still be unfinished

The [later program trial](./completion.md) keeps the remaining text in view during the read. The method and timings below describe the [earlier cursor query](https://github.com/kamp-us/tea-fabrika/blob/82d3367f14332abd8b7321b1fc0abd5c7f2c138e/kalfa/fabsh/prototype/parser/draft.mjs).

Type `from . use la` and stop. A program could really be named `la`. All three trials accept the syntax. A completion tool that looks only for a parser error has nothing to work with. Pressing Enter must still submit exactly `la`.

Compare three observations from [the handwritten reader](./cursor.mjs), [Peggy 5.1.1](./peggy/README.md) and [Lark 1.1.5](./alternative/README.md). The last two have their own install and run instructions. The first two drafts end where the next name begins.

| Draft               | Peggy's default expectation    | Lark interactive parser | Our reader at the cursor           |
| ------------------- | ------------------------------ | ----------------------- | ---------------------------------- |
| `from . use land, ` | Space, tab or lowercase letter | `IDENT`                 | Another import from `.`            |
| `@t7:`              | Space, tab or lowercase letter | `IDENT`                 | An event on `@t7`                  |
| `from . use la`     | Accepted                       | End, newline or comma   | Import from `.` starting with `la` |

[Peggy](https://peggyjs.org/documentation.html) can name a rule. [Lark's interactive parser](https://lark-parser.readthedocs.io/en/stable/classes.html#lark.parsers.lalr_interactive_parser.InteractiveParser.accepts) exposes possible next token types. Both could carry more context with different rules. We chose to keep that work in a few functions beside the handwritten grammar. The cost is maintaining the scanner, errors and recovery ourselves.

The earlier cursor query finds the token at the cursor, asks the existing grammar what belongs just before it and gives the editor the whole range to replace. In `from . use la|nd, try_once`, where `|` marks the cursor, the prefix is `la` and the replacement covers all of `land`. The comma and `try_once` survive. A name lookup over the caller's visible choices happens separately. Change the room to `~/bin` or remove the caller's choices and the list changes. Quoted text, posts and quiet lines offer nothing. An empty prompt belongs to waiting questions. See [the screen rules](https://github.com/kamp-us/tea-fabrika/blob/41f9943ca323fe50829cdadd2bcb7c43c73baedf/.kalfa/guidelines/programs/fabsh-screen.md#s17-tab-fills-what-is-sure-and-enter-is-exact).

## One JavaScript value occupies one argument

JavaScript [tagged templates](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Template_literals#tagged_templates) give the tag the literal pieces and the values separately. [Lit expressions](https://lit.dev/docs/templates/expressions/) use a related split for HTML. The tag can return any value.

```js
import { fab } from "./tag.mjs";

const ticket = 7;
const note = 'review" --branch "main';
const job = fab.step`land --ticket ${ticket} --notes ${note}`;
const plan = fab.step`schedule --fixed 5min --step ${job}`;
```

First try the note with a program that accepts both `--notes` and `--branch`. Ordinary interpolation into `write --notes "${note}"` gives two valid arguments, a note of `review` and a branch of `main`. Even the declaration checker accepts that call. With the tag, the note is one text value and no branch was supplied.

[The tag](./tag.mjs) reads the static text once per template object. It uses existing dollar words at recorded ranges to stand for substitutions. Each must occupy one complete argument value. It refuses a name, a flag, half a number, an insertion between quotes or a second name for the step. A static quoted `$arg1` remains text. The actual values never enter the scanner.

The tag accepts text, nonnegative safe integers and another step made by the same module. It binds fresh values on every call and runs [the same sample checker](./check.mjs) as the file. It returns a frozen description. A second ticket and then a repeat of the first leave the first unchanged. A string that looks like a command still fails in a Step field. A string spelling `@board` is text. A static actor can still be written in the template. A bad second substitution reports slot 2 even when the same word occurred earlier in a note.

The [cross-check](./embed.mjs) pairs 20 pieces of text in both orders, including quotes, backslashes, combining characters, emoji, flags and comment marks. All 400 cases produced the same checked nested arguments in JavaScript and the prompt, exec and file readers, for 1,200 comparisons. Only the comparison writes a quoted literal. The tag itself never pastes a value into source.

The first version allowed a JavaScript loop to build 65 nested values, although the literal reader stopped at 64. Each template looked shallow on its own. The reader and checker now use the same guard. [The test](./embed.mjs) covers 64 and 65 both ways. This matters whenever a limit applies to the assembled value.

Keep this as an experiment until a real JS caller needs the API. The useful boundary today is the ability to read and check a step without a runner. Sharing it with a browser or Node needs no new fabsh punctuation.

## How much time did rereading take?

The [timing script](./timing.mjs) measures each read with a monotonic clock after warming up. These are three independent processes on one Apple silicon Mac with Node 26.13.0. Each column shows the time in milliseconds that 95% of the samples met or beat. The three runs use the same fixed input order.

| Source                                                            | Reads per run |  First | Second |  Third |
| ----------------------------------------------------------------- | ------------: | -----: | -----: | -----: |
| 316 prefixes of six prompt lines                                  |        18,960 | 0.0075 | 0.0076 | 0.0074 |
| The same prefixes plus finding the cursor position in the grammar |        18,960 | 0.0260 | 0.0258 | 0.0262 |
| [32 lines](./flows/ready_for_me.fab)                              |         5,000 | 0.0765 | 0.0774 | 0.0812 |
| The same file with its first import rejected                      |         5,000 | 0.0742 | 0.0749 | 0.0665 |
| 64 varied copies in one synthetic 2,048-line file                 |           400 | 4.9205 | 4.8959 | 4.8913 |

Re-read a prompt while typing. Confidence 90% for these inputs. The extra parses simplify the cursor query. A long file could justify reusing work after an edit. Measure the editor on real projects before taking on that complexity. The large input deliberately repeats declarations. It exercises reading and the trial's local checks, and has no claim to be a valid workflow.

## What this cannot tell us

This measures no drawing, live name search, permission check, transport, actual execution or full graph check. The numbers vary with machine load. We did not compare the speed of parsers with different coverage. The cursor trial omits menu behavior and the full argument vocabulary. The tag uses sample signatures, including a smaller `land`. It has no JavaScript source map, wire format, version resolution, actor authority or production API. A step carries no permission to run. The browser compares checked arguments for single-line examples. A program can receive multiline text as a value without this trial defining a multiline literal.
