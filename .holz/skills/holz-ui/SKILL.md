---
name: holz-ui
description: Design, implement, critique and verify interface changes using Holz task scenarios, shared components, scoped decisions and rendered evidence. Works from files alone or with the Holz CLI.
---

# Design a change someone can verify

1. Describe one person's starting situation, the decision they face and the result they must recognize.
   Write a second ending for an interrupted or unsuccessful attempt.
2. Inspect the current screen, its implementation and another caller of the same component.
   Record which choices the brief requires, which the project approved, and which remain open.
   For a new product, use representative content and write down assumptions.
3. Sketch the route through the task, put the deciding evidence beside the action and write the actual control labels.
   Compare alternatives on identical data, viewport and state.
   Ask for a choice only when the alternatives change the outcome or an unresolved reusable treatment.
4. Implement the smallest shared change that covers the approved callers.
   Keep names, tokens, interaction conventions and deliberate exceptions traceable to their sources.
5. Render and operate the result, interrupt it, repair failures and repeat the affected checks.
   Hand off the observed outcome, evidence and any checks still open.

## Read by task

Each file below contains a procedure, an example to exercise and a primary source.
Start with the row that matches the work and finish with verification.
Read the [rulebook](references/rules.json) for exact applicability, exceptions, examples and measurement procedures.

| Work | File |
| --- | --- |
| Journey, navigation, information architecture, comparison and dashboards | [Structure](references/structure.md) |
| Forms, copy, asynchronous actions, empty states and recovery | [Interaction](references/interaction.md) |
| Hierarchy, typography, spacing, surfaces, components and themes | [Visual system](references/visual-system.md) |
| Reflow, responsive layouts, zoom, keyboard, touch and accessibility | [Access and layout](references/access-layout.md) |
| Rendered critique, acceptance evidence and handoff | [Verification](references/verification.md) |

## Read local choices

With file access alone, follow the links above and read relevant JSON in the project's existing `.holz/records/`.
Follow record IDs in `links` to the component, scenario or approved reference.
Read a decision's action, scope, exceptions and date together.
A deferred decision leaves the choice open.
Look for explicit personal guidelines in `holz-ui/preferences/` under the absolute XDG configuration directory (normally `~/.config`).
A local exception applies only to its recorded usages.
Use applicable accessibility requirements throughout.
When a personal treatment conflicts with an approved project choice, follow the project choice within its scope and explain the difference.
A reviewed screen becomes a reusable personal preference only through an explicit choice.

## Use an available CLI

- Run `holz guide "<task>"` or `holz context "<intent, role or file>"` before editing and `holz audit` to inspect observed differences.
- Use `holz review` for unresolved visual alternatives. Its first stdout line is the review URL. Subsequent decision lines are JSON objects with `event`, `lifetime` and `decision`.
- Retain the selected decision receipt for the current task. Pass its single JSON line on stdin to `holz check --decision -` for a visual check. Supply `--route URL` for a one-off scripted page.
- In a configured project, use `holz list decision` or `holz get ID` for full scope. Link affected records with `holz put record.json`.
- Run `holz check --changed` during implementation and `holz check --visual --run` for the project handoff. Inspect the result of `holz snapshot ID` and seek acceptance of the visual difference before `holz approve ID`.
