---
"@kalfa/github": minor
---

`GitHub.Login.deviceFlow` links a person's GitHub account through the App's device flow: it gives the code to show, then the person's tokens, `Redacted`. A new setting, `github.web-url`, says where GitHub's web pages answer, and `GitHubTest.answerDeviceFlow` fakes the flow in tests. A hand-built `Settings.Values` record now needs `webUrl`.
