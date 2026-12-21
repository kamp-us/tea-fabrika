# How-to guides

Each guide does one real task, for someone who already knows the basics. If you have not used the package yet, start
with the [tutorial](../tutorials/first-read.md).

## Reading

- [How to read change requests](read-change-requests.md): one by its id, a list a filter passes, the open one from a
  branch, and each read failure.
- [How to read reviews and checks](read-reviews-and-checks.md): the newest review of each reviewer, and a tally of the
  checks your policy needs.
- [How to read issues page by page, and catch up later](read-issues-page-by-page.md): one loop for a whole read and a
  later catch-up, and why it may see an issue twice.
- [How to read issue comments, and catch up later](read-issue-comments.md): every comment on a repository's issues, or
  one issue's, page by page.
- [How to read which issues a change request closes](read-closing-issues.md): one answer for every change request a
  filter passes.
- [How to check a repository's host settings](compare-host-settings.md): read the six settings and name the ones that
  differ from yours.
- [How to watch a read](watch-a-read.md): keep a read open, act on each new answer, and what a polled host can miss.

## Testing

- [How to test your code against the memory host](test-with-the-memory-host.md): seed a host, run your code on it, read
  the host back, and make a read or a write fail.

## Writing

- [How to make a commit on a branch through the host](make-a-host-commit.md): an edit, a lease on the branch, and every
  refusal.
- [How to post a comment](post-a-comment.md): on an issue or a change request, why a retry may post twice, and how to
  see whether an unclear one landed.
- [How to open or close a change request](open-or-close-a-change-request.md): open one or find the one already open,
  close one, and note it as its own write.
- [How to post a check on a commit](post-a-check.md): put a state on one check name.
- [How to record every write your program makes](record-every-write.md): wrap each writer over the host's own.

## Access and hosts

- [How to ask for an access grant](ask-for-an-access-grant.md): the proof your check gives, the grant, and a refused
  answer.
- [How to connect to GitHub](connect-to-github.md): the layer with the service's own login, the layer with a grant, and
  what each call needs.
