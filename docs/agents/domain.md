---
type: reference
status: active
---

# Domain Docs

How the engineering skills should consume this repo's domain documentation when exploring the codebase.

## Before exploring, read these

- **`GLOSSARY.md`** at the repo root.
- **`docs/decisions/`**: read the ADRs that touch the area you're about to work in.
  Start from `docs/decisions/DECISIONS.md`, which lists every ADR.

If any of these files don't exist, proceed silently. Don't flag their absence; don't suggest creating them upfront.
The `/domain-modeling` skill (a user-global skill, reached via `/grill-with-docs` or `/improve-codebase-architecture`
when installed) creates them lazily when terms or decisions actually get resolved; otherwise edit them directly
following `docs/rules/RULE-docs.md`.

## File structure

Single-context repo (most repos):

```
/
├── GLOSSARY.md
├── docs/decisions/
│   ├── ADR-kernel-is-pure.md
│   └── ADR-facts-append-only.md
└── ...
```

## Use the glossary's vocabulary

When your output names a domain concept (in an issue title, a refactor proposal, a hypothesis, a test name), use the
term as defined in `GLOSSARY.md`. Don't drift to synonyms the glossary explicitly avoids.

If the concept you need isn't in the glossary yet, that's a signal: either you're inventing language the project
doesn't use (reconsider) or there's a real gap (note it for `/domain-modeling`).

## Flag ADR conflicts

If your output contradicts an existing ADR, surface it explicitly rather than silently overriding:

> _Contradicts ADR-single-transport (single transport), but worth reopening because…_
