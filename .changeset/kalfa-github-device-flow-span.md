---
"@kalfa/github": patch
---

The device flow's span, `github.deviceFlow`, ends like a call's: failed, interrupted or not, with no value and no failure
cause, so GitHub's words for a refusal are on no span. The caller's error is unchanged and still holds them. A failure in the
caller's own stream after the flow now ends the span as a success.
