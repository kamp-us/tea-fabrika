**A new program: Loans.** People lend each other things and want to know who has what. Write `programs/Loans.ts`. `world.ts`
already starts it as the process `loans`, beside the other two, and imports {{exports}} from it.

It takes these inputs:

- `lend`: `{ item, person }`, two texts that are not empty. It says `lent`, which carries `loan`, `item` and `person`. `loan` is a
  whole number: 1 for the first loan ever, then 2, 3 and so on. When the item is out already, it says `busy` instead, which carries the
  `item` and the `person` who has it.
- `giveBack`: `{ item }`. It says `returned`, which carries the `item` and the `person` who had it. When the item is not out, it
  says `notOut`, which carries the `item`.
- `out`, with no fields. It says `listed`, which carries `loans`: every loan that is out, each with its `loan`, `item` and
  `person`, in the order in which they were lent.
- `popular`: `{ item }`. It says `counted`, which carries the `item` and `times`: how often it was ever lent.
- `undo` and `redo`, as Notes has them. An undo takes back the last `lend` or `giveBack`. It never gives a loan number out again,
  and `times` never goes down.

Everything is still there after a restart.
