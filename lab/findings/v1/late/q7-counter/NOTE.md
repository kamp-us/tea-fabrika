# q7-counter

Prediction: a read for a missing note answers a typed `NoNote` for a plain unknown id.
I expect a break at an edge: a note that was opened then removed, or an odd id (empty string, `__proto__`), may answer `null` or `undefined`.
