# Working on Spec2Docs

Start with [the roadmap](docs/development/roadmap.md) and the specification for the milestone being changed. [Requirements](docs/product/requirements.md) and [conventions](docs/product/conventions.md) define observable behavior. Keep the practical MVP boundary intact.

## Workflow

1. Write acceptance criteria and tasks for the change. Check the relevant [decisions](docs/decisions/README.md).
2. Use TDD. Reproduce the behavior with a failing Vitest test, implement the smallest change that passes, then refactor.
3. Review the diff against the criteria. Update affected documents and report checks actually run. Explain any unverified behavior.

Use pnpm. Run `corepack pnpm` with the pinned version and use the commands in package.json for lint, formatting, type checks, tests and build. Keep code, comments, tests, CLI and diagnostic text in English. Write internal design documents in Russian. Preserve the language of test authors.

## Boundaries

- Keep ts-morph inside the analyzer. Pass typed IR and plain source locations to other modules.
- Never execute analyzed tests, Playwright config, fixtures or helpers. Never interpolate secrets from the environment. Keep runtime state in memory for one invocation.
- Keep CLI presentation separate from structured diagnostics. Do not lose the source of a check inside a Page Object.
- Use isolated fixture projects. The sibling automation-exercise-tests project is an optional read-only reference, never a CI dependency.
- Keep exports file-based. Do not add synchronization, persistent manifests or unrelated backlog items to a milestone.
- Build one npm package with ESM and CommonJS entry points. Publication and licensing are separate decisions.

## Delegation

The main agent is the Tech Lead. Handle small, self-contained changes directly. For multi-agent development, use the [handoff and acceptance workflow](docs/development/agent-workflow.md). Follow the active session's delegation rules and any explicit user preference for solo work.

- For a scoped implementation, assign `developer` the relevant criteria and owned files. Use `architect` for changes spanning module contracts and `researcher` for unresolved version or format questions.
- For independent verification of a feature or risky fix, ask `qa_engineer` to test the criteria and `code_reviewer` to review the same stable change. Assign `technical_writer` when public behavior, examples or release notes change.
- Only the lead delegates. Give each writable path one owner at a time. Integrate changes, resolve conflicting findings against the spec and report remaining gaps. Leave product decisions to the user.
