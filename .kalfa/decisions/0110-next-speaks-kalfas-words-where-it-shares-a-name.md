# next/ speaks kalfa's words where it shares a name

libfabrika's `ledger`, `transport`, `permissions`, `telemetry`, `codehost`, `ci`, `access` and `settings` came before
kalfa's glossaries for the same subjects, and most of their clashes are names picked first, not choices against
kalfa. We decided that where a `next/` folder shares its subject with a kalfa context, it speaks that kalfa glossary as
it is and has no glossary of its own; its old names become "today's name" lines until they are renamed, and when
libfabrika later imports the kalfa package its words do not change. We chose this because the build order is kalfa's
libraries first and `next/` taking what it needs, because Rooms already showed the shape (its own context only for what
kalfa lacks, on Conversation's words), and because an agent then reads one word list per thing, not two and a
translation. The design ticket is https://github.com/kamp-us/tea-fabrika/issues/3164.

## Considered Options

- Keep `next/`'s own words, with a translation line on the glossary map for each pair: rejected, because the
  translation is a third thing to keep and the code will import kalfa anyway.

## Consequences

- **Process:** a restart is the same process with a new pid (decision 0065). `next/`'s `ProcessId` and "life" are
  pid, and its registered name is the process name.
- **Revision and position:** libfabrika's `pos` and `rev` are swapped; the Ledger's words win.
- Gateway, not door; Identity's human, sender and membership; session means a harness session only.
- kalfa glossaries gain lines about code that is not kalfa's, and libfabrika's old names stay wrong until a rename
  lands.
