# q7-control

Prediction: a plain map lookup that returns a tagged `NoNote` value for a missing id will pass with no special
mechanism. The type checker alone will stop a caller from treating the answer as a note without checking the tag.
