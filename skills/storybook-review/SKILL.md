---
name: storybook-review
description: Put UI design directions in front of the user on real device frames with Storybook Review — write and register a review file (JSONC), hand over the link, read the user's comments and verdicts, resolve them, and clean up. Use when the user should look at Storybook stories (draft variants or the live app) on desktop/iPhone/iPad/Android and give feedback.
---

# Storybook Review

Storybook Review renders any Storybook built with
`@columbus/storybook-addon-apple-device` on device frames (desktop, iPhone,
iPad, Android, custom; browser / home-screen / native shells; software
keyboard) with a controls widget for app runtime state and story args. The
user leaves comments, element pins, and 👍/👎 verdicts. **You drive it with
the `storybook-review` CLI.** It does not know about worktrees, branches, or
publishing; that is your job.

Design decisions happen in chat. The tool only shows what you registered and
collects feedback.

## Loop

1. **Make the stories.** One board (one CSF file) per design question with
   3–5 genuinely different variants; use args for tweaks inside a direction;
   add a `Live` variant when production already has the surface. In Columbus
   projects follow the `storybook-ui-review` skill (drafts under `draftRoots`,
   CSF 4). Optional `parameters.review = { question, summary, devices }` on
   the meta/story is shown in the Host.
2. **Serve it.** Any https Storybook origin works: usually
   `storybook-preview publish --project <id> [--pre-plan --base origin/main]`
   (prints the URL), or a dev server exposed with `hawk route`. It must be
   built with the current addon, otherwise Review runs in plain mode.
3. **Write the review file** next to your work, e.g.
   `<worktree>/storybook-review.jsonc`. `storybook-review example` prints an
   annotated template. Keep `id` stable: feedback is keyed by it.
4. **Check, then register.**

   ```bash
   storybook-review check ./storybook-review.jsonc      # validates file + boards/stories against the Storybook
   storybook-review register ./storybook-review.jsonc
   ```

   Errors name the JSON path and suggest the fix (`did you mean …`). Fix and
   re-run `check` until it passes; `--json` gives structured errors.
5. **Hand off.** `storybook-review open <id> [--board "Drafts/…"] [--device iphone18Pro]`
   prints the HTTPS URL (and a `storybook-review://` deep link) and switches
   the user's open Review window to it. Send the URL with one line of
   rationale per variant.
6. **Iterate.** When the user says they reviewed:
   `storybook-review feedback <id>` (Markdown; `--json`, `--all` for resolved,
   `--board`). Read it together with the chat. Change the stories and
   republish; edit the review file if boards/variants changed (the service
   reloads it within seconds, and the Host reloads in place on a new build).
   For every addressed comment:
   `storybook-review resolve <comment-id> --note "what changed"`. Only you can
   resolve; comments are never edited.
7. **Finish.** After the user decides, implement in production code, verify
   via the `Live` variant, then `storybook-review unregister <id>` and delete
   the review file. Feedback is kept; resolved items expire 180 days later.

## States and recovery

`storybook-review list` / `show <id>` report each review's state; the Host
shows the same with a copyable note for you.

| State | Meaning | Do |
|---|---|---|
| `ok` | rendering | — |
| `invalid` | the file or its boards/stories have errors; the last good version still renders | `storybook-review check <file>`, fix, save |
| `missing` | the registered file is gone (e.g. worktree cleaned) | recreate it and `register`, or `unregister <id>` if finished |
| `unreachable` | the Storybook does not answer (preview expired) | republish; update `storybook` if the URL changed |

- `register` refuses an invalid file and an `id` already registered from
  another existing file. Changing `id` in a registered file is an error —
  register a new file instead.
- Plain mode (no `/sbr-build.json`): rebuild the Storybook with the current
  addon; device shims, the controls widget, and pins need the bridge.
- The CLI talks to `/run/storybook-review/agent.sock`; if it cannot connect,
  the service is down — report that instead of retrying blindly.
