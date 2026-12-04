# About diagnostics

A diagnostic is one thing a package says about a place: a code, a severity, a message, a place and a hint. This page
is about why it has those five parts, why there is one way to report it, and why the package never prints.

## Written for an agent first

Most tools write diagnostics for a person at a terminal: a line of text, maybe colored. This package writes them for
an agent first. An agent does better with fields than with a sentence it has to parse. So a diagnostic is plain data,
and each field answers one question an agent asks:

- **Code**: which kind of thing is this? It stays the same when the words change, so an agent can match on it.
- **Severity**: must I stop? An `error` fails the subcommand; a `warning` is advice.
- **Place**: where? Its `_tag` says what kind of place, so an agent never guesses whether a string is a path, a
  variable or a flag.
- **Message**: what is so, as a fact.
- **Hint**: what to do next. Every diagnostic has one, so an agent is never left with a problem and no step.

A person still reads diagnostics. They read the text form, such as `notes/today.md:1`, which the command builds from
the same fields with `formatPlace`. The data comes first and the text is derived from it, never the other way around.

## A code is declared once

A package declares each code once with `Diagnostic.make`, and `report` takes only that declared value, never a plain
string. Two things follow. A typo in a code cannot reach a report: the code is checked where it is declared, and a bad
one stops the import. And every code has a long text, in Markdown, that a command can print on request. That is what
lets a message stay one short line: the detail lives in the long text, and the message only has to say what is so
here.

The code's root is the name of the subcommand that owns it, as in `config/unknown-setting`. A reader knows where to
look before reading the rest.

## One way in

The `Diagnostics` service takes only what `report` hands it. Its parameter carries a brand that only `report` adds,
so no caller can skip the checks, and no provider has to check again. A blank message, a blank hint or a bad place is
a bug in the code that reports, not a condition anyone can handle, so `report` dies rather than failing with an error
someone would have to catch.

A carried diagnostic is the one place that is not checked at once. A typed error builds its diagnostic in a getter,
where there is no Effect to fail in, so `carry` keeps the fields as given. They meet the checks when the handler
reports them, through the same `report`. A package whose tests report each of its errors sees a bad one there.

## The package never prints

The package never prints, never logs and never picks an exit code. Those belong to the command that runs the code.
There are three reasons.

- **The command knows its reader.** The same diagnostic may go to a terminal as a line, to an agent as JSON, or to a
  test as a list. Only the command knows which.
- **The exit code is one decision.** It depends on every diagnostic of a run, and on the subcommand's own failure. A
  package sees only its part.
- **Logging prints by default.** `Effect.log` writes to the console unless something replaces its logger. A package
  that logged its findings would print behind the command's back, so it reports through `Diagnostics` instead.

This is also why the package imports no other package of its repo. It sits at the bottom, and every package above it
can report without pulling in a printer.

## Places never name a person

A place under the home folder is written `~/...` or `$NAME/...`, never as an absolute path. An absolute path under a
home folder holds a login name, and a diagnostic may end up in a log, a ticket or a public pull request. The package
reads no home folder and no environment: a place only names where, and the reader's own shell expands `~`. For the
same reason a refused place says which rule failed and never repeats the path.

## What this page does not cover

The exact rules for each field are in the [reference](../reference/Diagnostic.md). How a command prints and picks
its exit code is in [Show a diagnostic's line](../how-to/show-a-diagnostic.md). Why a cause is hidden is in
[About hidden causes](./about-hidden-causes.md).
