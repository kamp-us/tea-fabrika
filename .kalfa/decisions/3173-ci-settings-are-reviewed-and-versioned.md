# CI settings are reviewed and versioned

In [the decision for #2816](https://github.com/kamp-us/tea-fabrika/issues/2816#issuecomment-7331207660), we chose a
reviewed, non-secret settings file in version control (since [3714](./3714-ci-numbers-live-in-the-workflow-that-uses-them.md),
the workflow files themselves) instead of the `CI_CONFIG` repository variable: CI uses a shared
schema and accepts only reviewed defaults or documented non-sensitive inputs (since
[3714](./3714-ci-numbers-live-in-the-workflow-that-uses-them.md), no schema: each number is written in its workflow,
reviewed like any change, and nothing checks its value). The file lets us review changes and
repair bad settings in the repo instead of asking someone to set an arbitrary variable outside that review.
Fixed presets would also avoid that handoff, but would take away the ability to tune individual settings.
