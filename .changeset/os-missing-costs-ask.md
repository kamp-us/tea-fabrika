---
"@kalfa/os": minor
---

Paid turns that never tell their cost no longer run without a limit. After ten turns with no cost in dollars, a job's next turn waits with the new reason `missing`, until the person who started the job looks and confirms the budget. A late amount takes its turn off the count. `facts` also gives `unpriced`, and `raise` now needs `missing` and `unpriced`, so a yes covers only the turns its person was shown.
