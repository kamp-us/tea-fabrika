---
"@kalfa/codehost": patch
---

A commit write now copies each byte array of its changes when it is made, and hands each adapter call a fresh copy of its ask. A caller who changes its own bytes or map after the write is made, or an adapter that changes the ask it was handed, no longer changes what a later call asks. This closes the gap the frozen-ask note left open.
