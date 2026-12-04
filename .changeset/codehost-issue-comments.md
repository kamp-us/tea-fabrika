---
"@kalfa/codehost": minor
---

Read issue comments, and rename the comment write's answer. `Comment.Comment` is now the whole comment a read gives (its target, author,
text and times); a comment write answers `Comment.Posted` (id and link), so a caller that named `Comment.Comment` for that answer renames
it. `Read.issueComments` gives one `Comment.Page` of a repository's issue comments, or one issue's, by update time, with `Comment.Since`
for the next page. The memory host holds whole comments (`addComment`, `changeComment`). The GitHub adapter drops pull request comments.
`/test` gives the shared laws as `issueComments`.
