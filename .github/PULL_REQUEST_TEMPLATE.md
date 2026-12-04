<!--
Write this for a teammate who has never worked on this part of Comms MCP.
Explain it the way you would if they sat next to you: plain words, short
sentences, and any project term explained the first time you use it.

The diff already shows how the code changed, so don't repeat it. In TL;DR, Why
and What changes, don't name files, functions, schemas or modules. Explain why
the PR exists and what changes in behavior: what the tools, their parameters and
their results do for the models and clients that call them. Tool and parameter
names are what callers see, so name them when they help. A refactor may name the
symbol it moves or renames when that is the point of the PR.

This repository is public. Don't link internal threads, documents or private
repositories, and don't paste real user data or tokens.

If the description doesn't fit on one screen, cut it or link to the issue.
Omit sections that don't apply, with their headings and placeholders.
Remove all instructional HTML comments from the final PR description.
-->

<!--
The PR title becomes the commit message on main, and semantic-release picks the
next version from it, so use a conventional title: feat: ..., fix: ..., docs: ...
-->

## ⚡ TL;DR

<!-- One or two sentences a reviewer can read in a few seconds. Don't repeat them in Why. -->

## 🤔 Why

<!--
What problem does this solve, or which feature is it part of? What happens today
without it? Ground it in the issue, the request or a measurement; don't invent a
problem. If a number helps, show it, and say how you measured it.
-->

## 🛠 What changes

<!--
Describe what changes in behavior, not in the code. For a change to a flow, a
before/after example or a Mermaid diagram often says more than paragraphs.

Add only if relevant, one sentence each: a trade-off, a known gap, a breaking
change for callers, and why the tools' fixed token cost went up if it did.

If the PR is part of a stack, describe only what it adds on top of the PR below it.
-->

## 🔗 Reference

<!-- GitHub issues (Closes #...), related PRs and public docs. -->

## 🧪 Test plan

<!--
Steps a reviewer can run against a test account, with checkboxes for what to
check. Call the changed tool with `npm run tool -- <tool-name> '<json-args>'`, or
through the MCP inspector (`npm start`). Cover the changed case, an edge case and
a related tool that should still work. Don't list CI commands.

If manual testing does not apply, replace the steps with a brief reason, e.g.
"Not applicable: this PR only changes tests; green CI is sufficient."

Example:
1. Run `npm run tool -- fetch-inbox '{"workspaceId":<id>}'`.
    - [ ] The result includes the new field.
    - [ ] Threads without it still load.
-->

## ✅ Checklist

<!-- Tick what applies; remove the rest. -->

- [ ] Added tests for bugs and new features.
- [ ] Updated the README and tool descriptions where callers see a change.
- [ ] Registered any new tool in every place AGENTS.md lists.
- [ ] Ran a Doistbot review and addressed its findings, or said why not.
