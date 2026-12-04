# About views

A view is how a page draws one process and sends it inputs. It is small on purpose: a codec, a fold and a few author
parts. This page is about why.

## Outputs are entries, presses are inbox entries

A page never calls a process. In the design, each output of a process is a `shown` entry on its output stream, and
each press an entry appended to its inbox. So a page and a process meet only on the Ledger, and either can be asleep,
restarting or in another place while the other works. A page that reconnects reads the stream again and draws the same
thing. On main, the view entry point holds the page's half and the inbox admission. The code that writes the output
entries ([#3226](https://github.com/kamp-us/tea-fabrika/issues/3226)) and the code that hands inbox entries to the
process ([#2143](https://github.com/kamp-us/tea-fabrika/issues/2143)) are not on main yet.

## The page mints the id

A press's id is made by the page, before it sends. That one id is the inbox entry's id, the step's delivery id, and the
id a `shown` or `refused` entry lists when it answers. So a page knows which entry answers which of its presses without
asking, and a resend after a dropped socket is one inbox entry, not two.

## A fold, not a store

A page's state is a fold of what it sent and what it heard: the newest data, its own waiting presses, and the latest
refusal of one of them. Hearing one entry twice gives what hearing it once gave. Only the page that sent a press shows
it waiting, and a closed page forgets its presses. There is no shared "pending" state to keep in step across pages.

## The view holds no state of its own

One person's selection or scroll belongs to that person's page, never to the program. A program's state is what every
page of it sees. Keeping the two apart means a program never changes because someone scrolled.

## The program's codecs, written once

`define` takes the program, so the view's `data` is the program's own outputs codec, and a press is encoded with its
own inputs codec. The author writes neither again, and the page and the process cannot disagree on a shape.

The same codec guards the inbox. A message a program cannot read would end its process as a defect, so the inbox
admission checks each append, inside the Ledger, against the inputs of the program the name runs. A bad press is
refused where it is sent, not where it would break.

## Keys only for inputs with no data

A key presses an input that carries no fields, such as `refresh`. An input that carries data needs the page to ask for
it, so it is the page's to wire, not a key row's. The page's own keys stay the page's: `keyed` answers none for any key
the view does not hold.

## What a view does not say

- **How to draw.** `render` returns whatever the page's library draws. The entry point imports no drawing library and
  the Ledger only as types, so a page can import it.
- **Who pressed.** Nothing checks who wrote an inbox entry yet:
  [#3334](https://github.com/kamp-us/tea-fabrika/issues/3334).
- **Who writes the output entries.** That is the runner's job,
  [#3226](https://github.com/kamp-us/tea-fabrika/issues/3226), on Cloudflare,
  [#2146](https://github.com/kamp-us/tea-fabrika/issues/2146), neither on main yet. Its section lands here with it.
