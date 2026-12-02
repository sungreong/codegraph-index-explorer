# AGENTS.md

This file gives coding agents basic guidance for working in this repository.

## Project Purpose

This repository is for a VS Code extension that works with Codegraph-enabled
projects.

When a workspace has an active `.codegraph` directory, the extension should make
Codegraph information easy to use from inside VS Code. The first priority is a
simple, practical experience: search for symbols or code information and show
useful results such as related file paths and locations.

The extension should stay lightweight and focused. Prefer features that help a
developer quickly find where something lives in the codebase over complex UI or
large workflows.

## General Guidelines

- Keep changes focused on the user's request.
- Prefer the existing project style, structure, and tooling.
- Read nearby code before editing so new changes fit the current design.
- Avoid unrelated refactors, formatting churn, or dependency changes.
- Do not overwrite user changes unless explicitly asked.

## Code Size

- Keep every source file under 1000 lines.
- If a file approaches 1000 lines, split responsibilities into smaller modules before adding more logic.
- Prefer clear, cohesive files over large catch-all files.

## Implementation

- Make small, understandable commits or changes.
- Use descriptive names for files, functions, variables, and types.
- Add comments only when they clarify non-obvious behavior.
- Prefer structured parsing and existing helper APIs over ad hoc string manipulation.
- Keep public interfaces stable unless the task requires changing them.
- Prefer simple VS Code commands, views, and quick-pick flows before adding heavier UI.
- Treat `.codegraph` availability as an important activation condition.

## Testing

- Run the most relevant tests, linters, or build checks after code changes.
- If a check cannot be run, mention why.
- Add or update tests when behavior changes or a regression risk is introduced.

## Documentation

- Update documentation when user-facing behavior, setup steps, or project conventions change.
- Keep documentation concise and accurate.

## Release and Publishing

- Marketplace publisher is `datanewbie-labs`; the Marketplace extension ID is
  `datanewbie-labs.codegraph-index-explorer`.
- Use a source-first release flow. Before publishing anywhere, merge the release
  source, tests, manifest, README, and changelog into `main` through a pull
  request.
- In the release pull request, update `version` in both `package.json` and
  `package-lock.json`, add a matching entry to `CHANGELOG.md`, and run
  `npm run package`.
- After the release pull request is merged, create the matching annotated
  `v<version>` tag from the verified `main` commit. The release workflow builds
  that tag, creates the GitHub Release, and attaches one VSIX plus its SHA-256
  checksum.
- Upload that exact GitHub Release VSIX to the Visual Studio Marketplace. Do not
  rebuild the Marketplace package locally or from another commit.
- Verify the Marketplace version after upload before considering the release
  complete.
- Never republish the same Marketplace version. If a packaged VSIX has already
  been uploaded, publish the next fix as a new patch version.
- Treat generated `.vsix` files as build artifacts. Do not commit them to the
  repository. The tagged release workflow owns the public release artifact.
- For local install tests before a release, keep the package clearly separate
  from the final Marketplace upload, either by using the next unreleased patch
  version or a clearly named throwaway VSIX. Do not ask users to install a VSIX
  whose version is already published unless it is the exact Marketplace build.
- Keep `node_modules`, `out`, `.codegraph`, `artifacts`, and generated VSIX files
  out of git.
