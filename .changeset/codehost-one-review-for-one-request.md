---
"@kalfa/codehost": minor
---

`Reviews.add` of `@kalfa/codehost/local` takes a third value, `request`: a name the caller gives one ask. The host adds one review for one request, so a retry after a lost reply succeeds and leaves one review, also when that review was taken back or its change request merged, closed or got a new commit since. Another ask under a saved request is `HostRefused` with `denied`, and an account whose newest answer already says the same gets no second one. A change request that ends as the host looks takes no new review. `Reviews.saved(request)` answers what a request asked for, or none.

To move a call over, pass a value that names the ask and stays the same when it is sent again, such as the id of the job that sends it. A file from before this change gains its new `review_requests` table as it opens, and an earlier version still opens a file that has it.
