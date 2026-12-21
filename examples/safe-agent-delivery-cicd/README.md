# Safe Agent Delivery — Reference 3-Lane CI/CD Repo

This reference repository accompanies the **Safe Agent Delivery** study track in LearnHarness. Every workflow and script here uses placeholder identities, `example.com` endpoints, and **illustrative commit SHAs** (`0000...0000`) — pin verified release commit SHAs and configure your own cloud OIDC trust policies before running in any live organization.

## Layout

| File | Purpose |
|---|---|
| `.github/CODEOWNERS` | Mandatory human code owners (uses `.github/` precedence so nothing can shadow root owners). Note: multi-team lines in GitHub enforce **OR** semantics; pair with a custom check/App for cross-team **AND** dual control. |
| `lane-router.json` | Declarative risk-tier rules routing every changed file across Lane 1, Lane 2, and Lane 3 (strictest-file-wins + `defaultLane` fail-escalation) |
| `.github/workflows/pr-lane-router.yml` | Always-on PR router classifying every changed file from `github.base_ref` so mixed PRs and unmapped paths never fail open |
| `.github/workflows/kill-switch-check.yml` | Reusable fail-closed gate checking global, per-lane, and per-agent switches |
| `.github/workflows/agent-evals-gate.yml` | Reusable offline eval regression gate checking finite scores, floor, and basis-point regression delta |
| `.github/workflows/lane1-agentic.yml` | Reusable Lane 1 workflow for low-risk, reversible, non-financial changes |
| `.github/workflows/lane2-hitl.yml` | Post-merge / reusable Lane 2 HITL workflow with required reviewers, OIDC, canary, and post-approval SOX evidence |
| `.github/workflows/lane3-ai-assisted.yml` | Post-merge / reusable Lane 3 dual-control workflow blocking Bot PR authors and autonomous commits |
| `scripts/generate-sox-evidence.mjs` | Plain Node script emitting a SHA-256 integrity-hashed change-evidence manifest (zero AI calls; case-insensitive SoD, rejects placeholders/`NaN`) |

## Quick check (local, offline, zero cost)

```bash
node scripts/generate-sox-evidence.mjs \
  --lane lane2-hitl \
  --change-id CHG-2026-0412 \
  --actor-agent policy-config-agent \
  --approver-human underwriter-lead-example \
  --commit-sha abc1234def5678 \
  --eval-score 0.96 \
  --kill-switch-status clear \
  --risk-tier regulated-rating
```
