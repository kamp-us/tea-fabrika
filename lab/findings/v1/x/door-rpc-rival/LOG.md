# door-rpc-rival: the log

## Guess, written at 08:43 UTC before any run

I had read the briefs, the `door-rpc` folder, the hand-made rival door and `rival/Machine.ts`. I had not looked at the
rival's study programs yet.

1. **It passes the judge**, all 129 checks for the same three applications and the changed programs, once each
   question with an argument has a schema for it.
2. **Size:** the serving part is candidate 2's 61 lines plus about 25: a group made from the declaration (about 15)
   and a handler for a question that reads the model and calls `machine.read` (about 10). So 80 to 95 lines of code.
3. **Casts:** 3 to 5 against candidate 2's 1, since the machine's declaration has forgotten its types.
4. **What an author must write more:** one schema for each question that takes an argument, and nothing else. One to
   three questions in each application, so under 10 lines each.
5. **The typed client is the real loss.** `Machine` erases tags and payload types, so upstream's typed client over a
   group made at run time has no types. An author who wants one must declare the group by hand.
6. **The attacks** go the same way as candidate 2's, but: a bug in a question also leaks its text, and a question's
   wrong answer is refused by upstream's encoding, where the hand-made door lets it through.
7. **Simpler to write?** Still yes for the program, no longer for the pair of program and typed caller.

**What would prove me wrong:** a judge's check that fails for a reason that is not a question's argument, a serving
part above 100 lines or under 70, or a typed client that works with no extra line from the author.
