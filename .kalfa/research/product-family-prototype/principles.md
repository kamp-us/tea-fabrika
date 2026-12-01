# Product-family principles: working notes

**Unapproved discussion draft.** Discuss one principle at a time. First settle the principles and guidelines, then use them to decide what information belongs where. Only then compare visual designs on the same content. The reading orders below are consequences to test, not a proposed layout.

**The question that remains open is identity.** Kalfa supplies independent libraries. Fabrikalfa proves them in real repo work. New Fabrika can build on what that work proves; it succeeds today’s Fabrika, not fabrikalfa. A reader can understand all of this and still find nothing distinctive about the family. Principles 2 and 3 concern usefulness; passing them does not settle principle 1.

## 1. Recognize the family in the work, not just in its heading

**Reader’s question:** “With the names covered, what makes these pieces feel related? Which helps me understand a repo change, and which helps me write a caller?”

- **Evidence and alternative.** The [worker reads an entry and interprets it as a record](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/fabrikalfa/src/RepositoryVariable.ts#L29-L45). That gives us two related jobs, not a visual answer. The [maker research](../product-family-language.md) supports sharing a vocabulary without sharing a frame. A mark used only at the point of attribution is a credible alternative: it leaves daily work quiet. Its cost is that recognition may end at the header. Neither approach has been tested with readers.
- **Reading order.** First, the object of the work: the variable or the call. Keep the result with its consequence, and the call with its return contract. Attribution can follow; the reader should not need a logo to find either answer.
- **Try it / failure.** Cover both nameplates in the [scrolled app and docs specimens](shots/identity/phone-specimens-light.png). Identify the two jobs, then point to a treatment of the content they share. If the only clues are `@kalfa`, a mark, or the fact that the pieces sit on the same sheet, this round has not shown family recognition. Later, mix in unrelated specimens to test that explanation.
- **Builder / Elm.** Give the repo record and developer reference their own forms. Judge their details at working size, not their resemblance to Linear. Use Manti where there is UI, not as a dependency of the Ledger. Elm offers no test of recognition; holding the model fixed makes the comparison fair.
- **Access.** On a real browser and screen reader, hear subject and explanation in a useful order; remove color and check that each job is still clear ([WCAG 1.3.1](https://www.w3.org/TR/WCAG22/#info-and-relationships), [1.4.1](https://www.w3.org/TR/WCAG22/#use-of-color)). Neither check measures identity.
- **Taste. Lean 85%** on the header-hidden test, not on a treatment. Doubt: recognition might require repeated use. Ask readers which detail they recognized after using the two pieces apart.

## 2. At a handoff, say what passes across and who decides what it means

**Reader’s question:** “I found the write record. If I read it through the Ledger, is the Ledger what stops a second write?”

- **Evidence and alternative.** No. The [app calls it a record](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/fabrikalfa/GLOSSARY.md#L26-L35); the [Ledger keeps an entry](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/kalfa/ledger/GLOSSARY.md#L11-L19). [The worker](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/fabrikalfa/src/RepositoryVariable.ts#L29-L70) makes the distinction in code. Keep only the local term in a routine view to save the reader a storage lesson. Explain both where a person crosses the boundary, rather than standardizing on a misleading noun. This follows the [research on caller contracts](../product-family-language.md); code does not establish where a reader needs that explanation.
- **Reading order.** First give each audience its own answer. At the handoff, put what the library supplies together with what the app decides. Revision and filtering details belong later, in the caller reference.
- **Try it / failure.** Choose **App and library** in [Parallel reading](index.html?variant=C). Scroll past the title; compare **Word** and **This case** with the [Ledger’s `read` reference](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/kalfa/ledger/README.md#L39-L45). `after` selects entries past a revision. If the explanation sends someone looking in `read` for a retry decision, it failed.
- **Builder / Elm.** Leave the repo explanation with fabrikalfa and the caller example with kalfa, not in a new pane both must visit. As in Elm composition, the parent interprets what its child supplies; the child does not acquire parent policy.
- **Access.** At narrow width with a screen reader, check that each term is heard with its owner even after the two examples stack ([WCAG 1.3.1](https://www.w3.org/TR/WCAG22/#info-and-relationships)).
- **Taste. Lean 90%** on explaining the boundary at the handoff. The meanings are settled; the placement is not. Remove the explanation from routine reading if people still locate the policy correctly.

## 3. Say what the evidence proves, then what that means for the next action

**Reader’s question:** “Did `CI_CONFIG` change? If nobody knows, can another write go ahead?”

- **Evidence and alternative.** [Checks, grants and writes are separate](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/fabrikalfa/src/Grant.ts#L321-L392). A start does not prove work is still running. [Failed and unknown can both return 502](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/fabrikalfa/src/RepositoryVariable.ts#L108-L126), but an unknown finish may have applied and [blocks another write](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/fabrikalfa/src/RepositoryVariable.ts#L44-L70). A transport code first is useful when diagnosing the endpoint, not when deciding what happened. These are possible results, not a production trace.
- **Reading order.** First say whether a change is known. Keep uncertainty and its consequence together: “The write may have applied. Another write is blocked.” Show the grant, checks and transport detail later as evidence, not as a substitute for the answer.
- **Try it / failure.** Scroll the title away in [the working study](index.html?variant=B), open **Was CI_CONFIG changed?**, and compare **Grant recorded**, **Start without a finish**, **Finish: failed** and **Finish: unknown**. Compare the last two with [`WriteMayHaveApplied` in Code hosting](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/kalfa/codehost/README.md#L124-L126). If a reader says “definitely failed, retry,” it broke. There is no demonstrated CLI for this write. A truthful CLI parallel is [finished with errors versus could not finish](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/kalfa/cli/README.md#L90-L93).
- **Builder / Elm.** Put the consequence beside the result in the record, not in a chassis status light. Derive the sentence from the recorded outcome; no timer turns a start into a success.
- **Access.** Check the distinction without hue. On a changing web result, use a real screen reader to hear the new meaning without moving focus ([WCAG 1.4.1](https://www.w3.org/TR/WCAG22/#use-of-color), [4.1.3](https://www.w3.org/TR/WCAG22/#status-messages)).
- **Law candidate. Lean 98%** on preserving the evidence-to-meaning mapping. Test each case; leave the wording open until readers can explain unknown without treating it as failure or an invitation to retry.

## Before any further comparison

The family study can settle what recognition would count, which meanings travel, and how to judge a candidate. It cannot assign a browser view, grant authority, desk focus, tile chrome or pipe. Decide the job and host explicitly before variants for a real surface. The [pinned routes](https://github.com/kamp-us/tea-fabrika/blob/cd24ad76/fabrikalfa/src/Routes.ts#L15-L19) establish grants and health, not a hosted Feed reader. Future type discussion starts upright. Interest in A’s `ffk` drawing and C’s spacing is neither a hybrid brief nor approval.

**Each candidate must be finished enough to ship before asking for a visual judgment.** Inspect the small name, punctuation, line breaks, spacing around the result and focus ring at actual reading size. Check wide, short and narrow, both looks, keyboard reading and activation, non-color cues, and contrast at rest and in relevant states. Fix, rerun and show the evidence for each candidate; a polished hero cannot compensate for a clipped call or an obscured control.

**What was checked:** the [existing rounds](README.md#three-visual-identities-one-specimen) record Chromium captures, keyboard checks, 320 px reflow, both themes, grayscale and calculated text contrast at rest. No checks were rerun for these notes. Those results do not establish recognition, assistive-technology behavior or production quality. The reader exercises, real screen reader pass, and checks on each future candidate and its actual host still lie ahead.
