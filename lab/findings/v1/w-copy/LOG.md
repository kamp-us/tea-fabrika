# Log: a copy that is safe for late messages

Hypotheses, written before the runs. Results are added below each one after the run.

Time box: about 20 minutes of work. Most experiments run on the 5-message trace, not on the whole week.

1. **Controls.** H: the 5-message trace with a copy from what is shown archives eggs. The same trace in place
   (same record, layout B) answers the retry with milk and shows `2:eggs`.
2. **Ways.**
   - (a) from what is shown. H: wrong.
   - (b) old inputs replayed under their ids. H: right when the new code answers as the old code did. H: wrong when
     it does not. Smallest case guessed: 1 message. The old code answered `save " milk"` with text `" milk"`, the new
     code trims, so the retry of that save answers `"milk"`. The caller holds another answer for the same message id.
   - (c) the whole record is copied (states, inbox, saved answers, history), as a file copy by the host. H: right,
     the retry gets its first answer and no step runs (the count of step rows does not change).
   - (d) states only, and a refusal for old messages. H: a record cannot tell from a message id alone that the
     message is older than the copy. It needs either the list of ids (then it is (c) without the answers) or the
     caller's word about which record it talks to (a generation). With a generation and note ids kept, the caller
     recovers by a read. With note ids handed out anew, the caller cannot recover.
   - (e) a new address. H: the retry to the old address gets the saved answer while the old record lives (that is a
     fork), and a `Missing` failure or nothing once it is gone. Not wrong, and the caller is left with (d)'s problem.
3. **Who can copy.** H: the host, below the program. An import input would have to say note ids, and the answers
   table is not a thing a program can say at all.
4. **Replay or new.** H: no case inside one record needs it. A lost request and a lost reply give the same retry
   answer, and the caller wants the same thing in both.
5. **The Undo button.** H: a whole-record copy under the same code keeps the button (`undone`). Under layout B it
   answers `changed`, as in place.
6. **A fork.** H: two whole copies answer one message id with two answers after they go apart, and neither can see it.

## Results

All run at 07:02 to 07:04 UTC. 52 tests pass (16 on the 5-message trace, 36 on the week).

1. Held. Both controls came as guessed.
2. (a) held: wrong in all six orders. (b) held both ways: right under layout B, and under layout C (trims) the retry
   of one `save` answers `"milk"` where the caller holds `" milk"`. (c) held under the same code, layout B and
   layout C, also after a kill and a second retry. One surprise: my first count of step rows went up by one at each
   open, because each open writes an `opened` row. The count now takes rows of type `step` only. (d) held on all
   three points. (e) held.
3. Not run as code. See the report for the reasoning and the line guesses.
4. Held: the two retries give the same bytes and the same state.
5. Held: `undone` under the same code, `changed` under layout B.
6. Held. Not guessed before the run, found in the source after: a copied record keeps its `born` value, and the
   kernel builds the id of outside work from it (`Process.ts` line 479), so two forks would hand the outside world
   the same id for two different requests. Not run.
