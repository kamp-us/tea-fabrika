# A decision takes the number of the pull request that adds it

Two branches each took the next unused number and landed decisions with the same one: two files were numbered 0066,
and clashes at 0064 and 0161 were fixed by hand. We decided that a decision's number is its pull request's number,
taken from GitHub once the pull request is open: draft as `0000-slug.md`, then `git mv` to the number, with no extra
zeros. One decision per docs pull request keeps numbers apart, so nothing checks for a clash. The 114 older decisions
that were alone in their first pull request took that number too; the 48 that came in batches keep 0001 to 0096,
since one pull request number cannot name several. This is why numbers jump from 0096 into the thousands.

## Considered Options

- A check on the merge queue over hand-picked numbers: keeps "the Nth decision" but adds a custom check and leaves the
  race.
- The number alone as the file name (`0139.md`), so git refuses a clash: a name stops saying what the decision is.
- Five digits with zeros in front: nobody does it, and "03613" reads oddly.
- Made-up numbers for the batch decisions.

## Consequences

- Rust names RFCs the same way; Go's proposals show what comes past 9999: no padding, and a plain listing is no longer
  in age order.
- Issues, pull requests and commit messages keep the old numbers and cannot be rewritten. `kalfa records search`
  shows a renamed file's old path among deleted records, so an old number still leads to its file.
- When we leave GitHub, the number comes from whatever numbers a pull request then.
