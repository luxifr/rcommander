---
name: release-notes
description: "Draft user-focused RCommander release notes for a stable SemVer tag from the commit messages and code changes since the previous stable release. Use when asked to generate or refine notes for a tagged release."
---

# RCommander release notes

Create release notes for the people who run and use RCommander, grounded in
what changed since the previous release. The output is a draft for a person to review, not a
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

## Read the changes

- Compare committed snapshots only. Ignore working-tree edits, including staged
  and untracked files.
- Read the commit messages and the diff between the two tags:

  ```sh
  git log --no-merges --reverse --format='* %s%n%b' PREVIOUS..TARGET
  git diff PREVIOUS TARGET -- . ':!.github' ':!.quality' ':!release-notes' \
    ':!package-lock.json' ':!docs/images'
  ```

- Commit subjects are hints and can be incomplete or wrong. Read the code to
  work out what a user would actually have seen. Documentation changes alone do
  not show what changed: a fix often touches no documentation.

## Write the draft

- Follow the audience, content and layout rules in `buildReleaseNotesPrompt` in
  `scripts/generate-release-notes.mjs`, which the release workflow uses. Read
  them there so both routes produce the same kind of notes.
- Give the title as `RCommander vMAJOR.MINOR.PATCH (TYPE release)`, where TYPE is
  `fix`, `feature` or `major` according to the version component that changed.
- If the changes are ambiguous, do not guess. Ask a focused question or clearly
  flag the uncertainty.
- After the draft, add a short **Grounding (not part of the release notes)**
  section naming the commits used and any important limitations.

Do not edit files, create tags, publish releases, or call a separate model API
as part of this skill. Use the active Copilot model and leave the final
publishing decision to the user.
