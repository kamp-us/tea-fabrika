---
summary: When a new edge starts taking pushes if the flow hears them late.
---

# Can a new edge take an older push?

Run `python3 check.py` in this folder. One source saves push 1 before anyone prepares the edge, push 2 while they prepare it, and push 3 after registration. The flow first hears all three in order after registration.

| How the flow selects work for the new destination | Pushes selected |
| --- | --- |
| Use the graph at first handling | 1, 2, 3 |
| Save the source revision read during preparation | 2, 3 |
| Save the source revision atomically with registration | 3 |

[Run 12](https://github.com/kamp-us/tea-fabrika/issues/3573#issuecomment-7691007060) showed an earlier push became a notice and the next took the new edge. [Follow](https://github.com/kamp-us/tea-fabrika/issues/3748#issuecomment-7861420425) starts reactions after a saved opening and preserves recorded route choices across edits. [Edges bind to process ids](https://github.com/kamp-us/tea-fabrika/issues/3607#issuecomment-7695866684).

**Owner choice for a push the flow has yet to hear.** Does eligibility begin at registration or depend on the graph when the flow first handles the push? Registration avoids surprising sends after a delay. It costs a saved source boundary per edge and a way to order registration against source writes. An early read still lets push 2 through.

After a simulated crash, a saved notice stays a notice. Reusing the destination name or losing source read or destination use for either sender or edge author blocks delivery. Two permitted attempts produce one receipt. The model assumes atomic registration and an inbox that recognizes repeated ids. It exercises no runner, storage, access service or external effects.
