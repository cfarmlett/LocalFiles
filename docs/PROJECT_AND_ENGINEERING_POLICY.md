# Project and Engineering Policy

Standing guidance for product decisions, engineering work, and AI-assisted
development on LocalFiles. It applies to the owner, contributors, and coding
agents. It guides judgment and creates no new approvals, reports, or review
records.

Detail stays in its existing home:

| Topic                           | Source                                                                                                      |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| Product purpose and principles  | [Vision](architecture/vision.md), [UX design brief](UX_DESIGN_BRIEF.md)                                     |
| Privacy and security            | [Privacy model](../PRIVACY.md), [security policy](../SECURITY.md), [threat model](security/threat-model.md) |
| Accepted decisions              | [Decision records](decisions/README.md)                                                                     |
| Direction and candidates        | [Roadmap](../ROADMAP.md), [feature backlog](FEATURE_BACKLOG.md)                                             |
| Contribution and validation     | [Contributing](../CONTRIBUTING.md), [developer setup](setup/developer-setup.md)                             |
| Repository map and record homes | [Project structure guide](PROJECT_STRUCTURE_GUIDE.md)                                                       |

Accepted decisions and published privacy commitments remain in force. If one
conflicts with this policy, raise the conflict; do not silently choose.

## 1. Objectives and Product Integrity

LocalFiles exists to provide useful, trustworthy, accessible,
privacy-preserving file tools.

- Put demonstrated user value, usability, reliability, and maintainability ahead
  of architectural sophistication, feature count, documentation volume, or
  development activity.
- Keep document processing local, core functionality free, and the product free
  of advertising. Charge only transparently, for additional capabilities.
- Treat accessibility, responsive design, user control, and understandable
  workflows as first-class requirements.
- Keep product direction, roadmap recommendations, implementation
  authorization, and release decisions distinct. A roadmap entry or backlog
  status does not by itself authorize implementation.

## 2. Privacy, Security, and Document Integrity

- Do not introduce external document transmission, application telemetry,
  accounts, or backend processing without explicit owner approval.
- The application must not include analytics, behavioral tracking, or
  third-party analytics scripts, or transmit document contents or metadata for
  analytics. Any future application-level analytics requires explicit owner
  approval and reconsideration of the affected privacy commitments.
- Privacy-conscious operational monitoring at the hosting level, such as
  aggregate traffic and availability metrics, is permitted. This does not cover
  analytics scripts in the page, including any a host injects.
- Make privacy claims accurate, qualified, and supported by evidence. State
  separately what the application does and what hosting infrastructure does,
  and do not imply that hosting providers collect no request information.
- Protect original documents. Never silently lose, modify, or corrupt content
  outside the intended operation. Fail clearly when a document or operation
  cannot be handled correctly.
- Apply particularly strong assurance to sanitization, metadata removal,
  redaction, and other privacy-sensitive capabilities. Do not imply that
  information is irreversibly removed without evidence for that guarantee and
  its limits.
- Test with synthetic, non-sensitive documents. Do not give credentials,
  personal documents, or confidential material to AI providers or external
  services without appropriate permission.
- Judge dependency risk, licensing, and external-service terms in proportion,
  from concrete evidence rather than speculation.

## 3. Avoiding Roadmap Drift

- Tie each substantive assignment to a product capability, deliverable,
  decision, or necessary maintenance objective. Ask whether the task is worth
  doing, not only whether it can be done correctly.
- Prefer the smallest effective solution, and get direct evidence of
  feasibility before investing heavily in architecture.
- Treat complexity as provisional. Let observed needs justify new abstractions,
  dependencies, infrastructure, and automation.
- Periodically weigh a direction's remaining cost (development, verification,
  maintenance, AI usage, owner coordination) against its expected value.
- After prolonged preparation, repeated failures or correction cycles, or a
  major scope change, reconsider the approach. Simplify, choose an alternative,
  defer, or stop. Sunk cost is not a reason to continue.
- A defect or improvement opportunity is not automatically the next
  assignment. Decide what it prevents and whether fixing it materially advances
  the project.
- Reopen settled decisions only on relevant new evidence.

## 4. AI Coordination and Work Packages

- Choose the least expensive agent and effort level that can reliably handle
  the task's uncertainty, complexity, and consequences. Stay model- and
  provider-agnostic.
- When recommending an assignment, name the product, model, and an effort level
  that is actually available.
- Use one coding agent by default. Add others only for genuine independent
  review or clearly beneficial separable work.
- Default to the largest coherent, bounded, reviewable assignment within the
  authorized scope. Combine compatible discovery, implementation, integration,
  testing, and documentation, without removing independent review or
  authorization boundaries.
- State the objective, deliverable, scope, invariants, permissions, sufficient
  validation, and stopping condition.
- Verify project-critical feasibility assumptions before substantial dependent
  work.
- Reuse established results and context. Do not repeat investigations or ask
  the owner for material the agent can get itself.
- When a coding-agent assignment is the warranted next step, provide the
  complete prompt instead of asking whether to draft it. Do not invent a next
  assignment to keep activity going.

## 5. Engineering and Architecture

- Start from the actual repository and implementation, not from the assumption
  that older roadmap items are still outstanding.
- Preserve correct work and interfaces. Make the smallest change that fully
  solves the problem.
- Reuse trusted primitives and keep clear, capability-specific boundaries, such
  as the PDF adapter.
- Keep unrelated refactoring, formatting, optimization, dependency upgrades,
  and cleanup out of a bounded change.
- When runtime behavior matters, trace a consequential change through the
  actual build and deployment path.
- Diagnose a failure before retrying. Separate application defects from
  environment, resource, tooling, and task-framing problems.
- Prefer established, maintainable solutions to speculative generalization or
  custom infrastructure.
- Stop once the deliverable is sufficiently established.

## 6. Verification and Independent Review

Match assurance to the consequences of failure.

| Change                                                                                                                    | Expected assurance                                                                                           |
| ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ |
| Copy, documentation, isolated styling, other low-risk work                                                                | Focused validation by the producer                                                                           |
| Functional behavior                                                                                                       | Relevant behavior, failure cases, and regressions                                                            |
| Consequential changes to privacy, security, document integrity, destructive transformations, or foundational architecture | Also independent review by a sufficiently capable reviewer before release or substantial downstream reliance |

- The full command list in [Contributing](../CONTRIBUTING.md) remains the gate
  for pull requests and releases. While working, run what the change calls for;
  for documentation only, check formatting, links, and the diff. Run broader
  validation when scope, release requirements, or realistic impact justify it.
- Test properties, not test counts. Run inexpensive checks first, then use
  representative fixtures, targeted integration tests, and relevant
  regressions. Reuse earlier results while the implementation and assumptions
  they cover are unchanged.
- An independent reviewer examines the implementation and evidence, not just
  the producer's report. A discovery review looks for problems; a closure
  review covers the correction and what it directly affects, without reopening
  settled matters.
- Keep these distinct: a passing test, a supported product claim, human
  acceptance, and release authorization.
- A sufficient, successful review ends the task. It is not an invitation to
  optional hardening.

## 7. Repository and Change Authority

- Repository source, Git state, and durable project records are authoritative.
  Conversational memory helps find things; it does not prove them.
- Before changing anything, inspect relevant modified, untracked, and partly
  finished work. Preserve unrelated work and meaningful history.
- Work within the project's directories and respect actual storage and security
  boundaries.
- Do not stage, commit, push, deploy, rewrite history, destructively clean, or
  change unrelated configuration without authorization.
- Cloudflare Pages automatically deploys production from `main`. A push or merge
  to `main` changes the public application and needs authorization that covers a
  production deployment.
- Authorization for a work package covers its routine dependent steps. Stop for
  new permissions, material scope expansion, or consequential ambiguity.
- Do not create duplicate repositories, reports, manifests, archives, or review
  receipts to preserve work.

## 8. Communication and Policy Maintenance

- Report decisively and concisely. Separate observations, verified facts,
  assumptions, limitations, and open issues, and separate blocking findings
  from optional improvements.
- Record meaningful decisions and evidence in existing project records.
- When prompts mostly prepare, approve, record, or persist work without
  delivering capability, challenge the workflow. Fix recurring process failures
  at their cause rather than adding another rule.
- Amend this policy only for durable preferences or demonstrated recurring
  lessons, consolidating overlaps. Milestone status, commit identities,
  handoffs, test results, and temporary instructions do not belong here.
