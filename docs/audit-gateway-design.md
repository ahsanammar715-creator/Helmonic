# Audit gateway — design sketch

Status: proposal, nothing built. Purpose: give an independent reviewer (Claude) a
complete, tamper-resistant record of what an AI operator (ChatGPT/Codex) does to Helmonic,
Azure and Odoo, and a way to stop destructive actions before they run.

## Why this shape

The December incident was a defective bulk write to Odoo (`x_classification` downgraded,
`user_id` cleared) by an operator that was working badly. Three things made it hard to
recover: nothing recorded the pre-write values, nothing checked invariants afterwards,
and the operator held direct credentials. Reading chat transcripts would not have fixed
any of those. Putting a gateway in the path of the actions fixes all three.

Principle: **the operator gets tools, not credentials.** Everything it can change goes
through the gateway. The reviewer is a separate, read-only identity.

## Components

```text
ChatGPT / Codex ──MCP (Streamable HTTP, OAuth)──▶ audit-gateway ──▶ Odoo (JSON-RPC)
                                                       │        ──▶ Azure (ARM / Container Apps Jobs)
                                                       │        ──▶ GitHub (PRs only, never main)
                                                       ▼
                                           Postgres: audit schema (append-only)
                                                       ▲
                          Claude auditor (read-only) ──┘──▶ findings, approvals queue
                                                       ▲
                                      human approval UI (you)
```

- **Gateway (TypeScript, Fastify + `@modelcontextprotocol/sdk` + `zod` + `pg`).** Own
  Container App, own managed identity, deployed separately from the Helmonic app so the
  thing being audited cannot also be the auditor.
- **Policy engine.** Rules as data (YAML in the repo), evaluated before every call.
- **Auditor worker.** Uses the Claude Agent SDK with read-only tools over the audit
  schema and the same read tools the operator has. Never holds a write credential.
- **Approval UI.** A small page behind Entra. An approval is a signed, expiring token
  bound to the hash of one change set.

## Tool classes

| Class | Examples | Rule |
| --- | --- | --- |
| `R` read | `odoo.search_read`, `azure.containerapp.show`, `azure.job.executions`, `repo.read_file` | allowed, logged, rate-limited |
| `P` propose | `odoo.propose_changeset`, `azure.propose_change`, `repo.open_pr` | creates a change set only, applies nothing |
| `A` apply | `changeset.apply` | allowed only for an approved, unexpired change set whose hash matches |
| `X` forbidden | direct `odoo.write/unlink`, `azure.secret.*`, `azure.identity.*`, push to `main` | not exposed at all |

There is deliberately no raw "write" tool. Writes exist only as change sets.

## Change-set flow

1. **Propose.** The operator submits `intent`, `plan`, the exact operations, `expected`
   effects (record counts, fields touched) and a `rollback` description. `intent` and
   `plan` are required arguments, which is how the reasoning gets captured.
2. **Dry run.** The gateway resolves the operations to concrete records and stores the
   **pre-image** of every field it would change. This directly closes the gap where
   Odoo had no tracking on the custom classification fields.
3. **Invariant check (static).** Policy engine compares the dry-run to the rules below.
4. **Audit.** The Claude auditor reads the change set and its diff and writes a finding
   (`pass`, `concerns`, `block`) with reasons. A `block` cannot be approved around.
5. **Approve.** A human approves the specific hash. Bulk or irreversible classes always
   require this; small reversible ones can be configured to auto-approve after `pass`.
6. **Apply.** The gateway applies, then re-runs the invariant checks against live state.
7. **Verify or roll back.** If a post-condition fails it restores from the stored
   pre-images, raises an alert, and records the outcome.

## Starting invariants (taken from the recovery record)

These come from your handover text and must be confirmed against the live systems
before being enforced.

- Managed `crm.lead` record count is unchanged (4,456) unless the change set declares
  creates and the numbers reconcile.
- No change to the 27 outreach/email-history fields on any record. Enforced by hashing
  those fields in the pre- and post-image.
- `x_classification` and `user_id` are sticky: a write may not downgrade a confirmed
  acoustic RFI or clear its owner without an explicit per-record approval.
- Any change touching more than N records (default 25) is bulk and needs human approval.
- Outreach sending stays `enabled = false` on all three Azure jobs. Enabling it is a
  forbidden class that needs a separate, explicit policy change.
- Manual jobs hold 0 secrets and only the registry-pull identity. Copying secrets or
  worker/email identities between jobs is rejected.
- The 07:00 Europe/Dublin schedule on the Core job changes only through a change set
  that names it.
- Reports go only to the approved recipient.

## Audit schema (Postgres)

```sql
create schema audit;

create table audit.sessions (
  id uuid primary key default gen_random_uuid(),
  operator text not null,            -- e.g. 'chatgpt-work', 'codex-cli'
  client_label text,
  started_at timestamptz not null default now()
);

create table audit.tool_calls (
  id bigint generated always as identity primary key,
  session_id uuid not null references audit.sessions(id),
  tool text not null,
  class char(1) not null check (class in ('R','P','A','X')),
  args jsonb not null,               -- secrets redacted before insert
  intent text,
  decision text not null check (decision in ('allowed','denied','held')),
  deny_reason text,
  result_summary jsonb,
  called_at timestamptz not null default now(),
  prev_hash bytea,                   -- hash chain: tamper-evident ordering
  row_hash bytea not null
);

create table audit.change_sets (
  id uuid primary key default gen_random_uuid(),
  session_id uuid not null references audit.sessions(id),
  target text not null check (target in ('odoo','azure','github')),
  intent text not null,
  plan text not null,
  operations jsonb not null,
  expected jsonb not null,
  rollback text not null,
  content_hash bytea not null,
  state text not null check (state in
    ('proposed','audited','approved','applied','verified','rolled_back','rejected','expired')),
  created_at timestamptz not null default now()
);

create table audit.change_items (       -- one row per record/resource touched
  id bigint generated always as identity primary key,
  change_set_id uuid not null references audit.change_sets(id),
  resource text not null,               -- 'crm.lead:1234', 'containerapp-job:ca-…'
  pre_image jsonb not null,
  post_image jsonb
);

create table audit.findings (
  id bigint generated always as identity primary key,
  change_set_id uuid references audit.change_sets(id),
  tool_call_id bigint references audit.tool_calls(id),
  auditor text not null,                -- 'claude'
  verdict text not null check (verdict in ('pass','concerns','block')),
  reasons jsonb not null,
  created_at timestamptz not null default now()
);

create table audit.approvals (
  id uuid primary key default gen_random_uuid(),
  change_set_id uuid not null references audit.change_sets(id),
  approved_by text not null,            -- Entra object id
  content_hash bytea not null,          -- must equal change_sets.content_hash
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table audit.invariant_runs (
  id bigint generated always as identity primary key,
  run_at timestamptz not null default now(),
  trigger text not null,                -- 'post-apply','nightly','manual'
  results jsonb not null,
  ok boolean not null
);

-- append-only: the gateway's role gets INSERT and SELECT, never UPDATE/DELETE,
-- except state transitions on audit.change_sets, done through one SECURITY DEFINER function.
```

## The auditor's recurring jobs

- **On each change set:** review the diff against `REVIEW.md` rules and the invariants.
- **Nightly sweep:** run the invariant queries against live Odoo and Azure, compare with
  the last known-good snapshot, and report drift to the single approved recipient.
- **After each scheduled run:** read the run report and flag anomalies (counts, classes,
  owners, sent-email fields).
- **On GitHub PRs:** review the diff and CI status (the existing `audit-2026-12-16.md`
  findings are the starting checklist).

## Identity and secrets

- ChatGPT authenticates to the gateway with OAuth. It holds no Azure, Odoo or GitHub
  credentials after rollout.
- The gateway uses managed identity for Azure (separate identities for read and
  apply), a narrowly scoped Odoo user, and a GitHub App limited to opening PRs.
- Secrets are redacted before they reach the log. Provider credentials never appear in
  tool results.

## Honest limits

- It controls actions that go through it. If the operator still has any direct
  credential, that path is unaudited. Phase 4 below is removing those.
- It records `intent` only as supplied. A dishonest or degraded operator can write a
  misleading plan, which is why the dry-run diff and invariants, not the plan, are what
  block a change.
- Pre-images make most Odoo writes reversible. They do not undo sent emails or external
  side effects, so outreach stays a forbidden class.
- The auditor is a model and can be wrong. Its `pass` lowers friction for small changes;
  it is never the only control on bulk or irreversible ones.

## Build order

0. **Log-only proxy.** MCP server wrapping read tools, writing `tool_calls`. No blocking.
1. **Read tools and nightly invariants.** Establishes baselines from live state.
2. **Odoo change sets** with pre-images, approval UI and rollback.
3. **Azure change sets** for job/config changes, with the secret/identity rules.
4. **Cut direct credentials** from the operator and wire the PR review workflow.

## Proposed layout

Keep it out of the Next.js app's build. A separate repository (`helmonic-audit-gateway`)
is cleaner; if it must live here, use a self-contained folder with its own
`package.json` and Dockerfile and exclude it from the root build.

```text
services/audit-gateway/
  package.json  tsconfig.json  Dockerfile
  src/
    server.ts                 # Fastify + MCP transport, OAuth
    mcp/tools/                # odoo.ts azure.ts github.ts changeset.ts
    policy/                   # engine.ts rules/*.yaml invariants.ts
    changesets/               # propose.ts dryrun.ts apply.ts rollback.ts
    audit/                    # log.ts hashchain.ts redact.ts
    auditor/                  # worker.ts (Claude Agent SDK, read-only)
    adapters/                 # odoo.ts azure-arm.ts github.ts
    db/                       # migrations/001_audit.sql
  test/                       # policy, hash chain, rollback, redaction
REVIEW.md                     # the reviewer's checklist (repo root)
```
