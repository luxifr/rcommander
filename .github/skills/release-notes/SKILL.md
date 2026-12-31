---
name: release-notes
description: "Draft customer-facing RCommander release notes for a stable SemVer tag by comparing README.md and Markdown under docs/ with the previous stable release. Use when asked to generate or refine notes for a tagged release; do not use commit messages as the narrative source."
---

# RCommander release notes

Create concise, user-focused release notes grounded in the documentation that
shipped with the release. The output is a draft for a person to review, not a
published release.

## Select and validate the release tags

1. Use the tag the user names. If they do not name one, use the stable release
   tag pointing at `HEAD` only when there is exactly one; otherwise ask which
   tag they mean. Do not silently choose the highest tag.
2. Accept only the stable tag format `vMAJOR.MINOR.PATCH` with non-negative
   integer components and no leading zeroes, matching this repository's
   release workflow. Confirm that the target tag exists.
3. If a local `main` or `origin/main` ref is available, check whether the
   target commit is reachable from it. If it is not, say so and ask before
   presenting the tag as an official release. If neither ref is available,
   say that main-branch membership could not be verified.
4. Find the previous release among stable SemVer tags whose commits are
   ancestors of the target commit and whose versions are lower than the target.
   Choose the highest such version using numeric SemVer comparison, not tag
   dates or lexical string order. If no previous stable tag is available, ask
   whether to treat this as the first release instead of inventing a baseline.
5. If either tag or its objects are missing locally, ask the user to fetch the
   relevant tags. Do not fetch or otherwise modify repository state yourself.

## Compare the documentation

- Compare committed snapshots only: use the target and previous tag refs for
  every read. Ignore working-tree edits, including staged and untracked files.
- Use only `README.md` and Markdown files under `docs/` as evidence for what
  changed. Exclude images, other binary assets, commit messages, pull requests,
  issue descriptions, and source-code changes from the release-note narrative.
- Inspect the text diff between the two tags, then read the complete versions
  of changed pages at both refs for context. Consult unchanged documentation
  at the target ref only to clarify product terminology or existing behavior.
- A documentation edit is not automatically a user-facing feature. Separate
  meaningful changes in what users can do or expect from corrections,
  rewording, and presentation-only changes.
- If the documentation is ambiguous or contradictory, do not guess. Ask a
  focused question or clearly flag the uncertainty.

## Write the draft

- Return Markdown ready to paste into a GitHub Release, titled
  `RCommander vMAJOR.MINOR.PATCH`.
- Lead with a short, benefit-focused summary, then include only the few
  highlights that the documentation supports. Explain what users can do and
  why it matters in plain language.
- Add upgrade or compatibility notes only when the tagged documentation
  explicitly supports them. Omit empty sections.
- Keep the tone clear and confident, but avoid hype and unsupported claims
  such as performance, security, or reliability improvements.
- Do not include commit or pull-request IDs, internal implementation details,
  or changes inferred from undocumented code.
- If the docs contain no substantive user-facing changes, say that they do not
  support meaningful release highlights; do not pad the notes with typos or
  image changes.
- After the draft, provide a short **Grounding (not part of the release
  notes)** section listing the changed Markdown pages used and any important
  limitations, such as undocumented changes being out of scope.

Do not edit files, create tags, publish releases, or call a separate model API
as part of this skill. Use the active Copilot model and leave the final
publishing decision to the user.
