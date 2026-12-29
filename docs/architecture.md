# Architecture

[Project overview](../README.md) · [Commissioning case study](case-study.md) · [Operations](operations.md)

## Request path

| Stage | Behaviour |
| :--- | :--- |
| **Intake** | The [API](../src/copilot/api/routes.py) loads a fixture, an approved controlled ticket or a ticket supplied by the private Zendesk sidebar. The local console uses fixtures. |
| **Retrieval** | The [retriever](../src/copilot/retrieval.py) scores chunks from the approved dataset using the subject and body. |
| **Policy** | [Blocking rules](../src/copilot/guardrails.py) run before any draft call. The [service](../src/copilot/service.py) withholds a draft on insufficient evidence, an incident, a financial review or an unsupported restoration estimate. |
| **Generation** | Only an eligible case reaches a [draft provider](../src/copilot/model_provider.py). A provider error changes the route to `escalate` with a `model_unavailable` finding. |
| **Review** | The service stores the latest suggestion and appends an event carrying the request ID. The [console](../frontend/src/App.tsx) shows sources, findings and decision history. Manual draft edits stay in the browser. |

## Retrieval contract

The service splits articles into chunks of up to 120 words and includes the title when tokenising each chunk. An eligible chunk must share at least one term with the query. The lexical score is the fraction of distinct query terms in the chunk. Repetition cannot increase that fraction.

Each token also contributes to one of 128 signed features using SHA-256. The ranker combines **72% lexical coverage** with **28% cosine similarity**, flooring negative similarity at zero. These features require no trained embedding model. Ties resolve by document ID and chunk position. The default limit is three chunks and the minimum top score for drafting is 0.18. The API retains the field name `confidence` for compatibility. The console presents it as a retrieval score.

The API builds its in-memory search index from the loaded dataset at startup. PostgreSQL stores the articles, chunks and vectors alongside operational records. Search does not query a pgvector index. Restart the API after changing the source dataset. Resetting fixtures reloads the dataset already held in memory.

| Ranking miss | Evidence |
| :--- | :--- |
| [S3](../data/support-cases.json#L81-L87) | The team reports 503 errors. The ranked articles are A2, A3. |
| [S38](../data/support-cases.json#L361-L367) | The team requests a restoration time. The ranked articles are A2, A3, A5. |

In both cases the incident guide A3 appeared behind billing guidance A2. A3 refers to widespread incidents without using the ticket's numeric status code. The incident and unsupported ETA rules operate on the ticket itself, so neither case reaches a draft provider. Evaluating only the top three would hide both ranking errors.

## Model providers

The deterministic provider copies the highest-ranked approved chunk and adds its article ID. This is an extractive baseline for repeatable testing. The optional Bedrock provider calls a hosted model with redacted input, a fixed timeout, a bounded output and a list of approved citations. Tests use [stubbed Bedrock responses](../tests/test_model_provider.py), including empty text, missing or unknown citations and a citation without a response.

The default hosted model ID is `openai.gpt-oss-20b-1:0`. The repository contains inference integration. It includes no training job or model weights.

## Evaluation contract

[The evaluator](../src/copilot/evaluation.py) runs each synthetic case through the same preview method used by the console. It leaves the review queue and audit history unchanged. The [CLI](../src/copilot/cli.py) records the dataset digest, provider, thresholds and per-case results. Report schema `2.0.0` distinguishes retrieved and cited article IDs.

| Metric | Rule for a passing run |
| :--- | :--- |
| **Route accuracy** | Every predicted route must match its label. |
| **Article recall** | Mean per-case recall across cases with expected articles must reach 80%. The 37 labelled cases contain 38 expected article IDs. First-place hits are a separate diagnostic. |
| **Risk recall** | Mean per-case recall must reach 100% across the 15 cases with 18 expected tags. Contact or payment card findings also count towards the general `pii` label. |
| **Draft citations** | Each draft must contain a citation, include every expected article ID and use only IDs in the retrieved set. The report calls this `grounded_draft_rate`. |
| **Routing and review** | No blocked or escalated result may contain a draft. Every result must require human review. |
| **Sensitive content** | No draft may match the configured redaction rules. These checks cover specific patterns only. |

An unlabelled case has `null` recall for that metric. A suite with no article labels, no risk labels or no drafts cannot pass all gates. A passing marker check cannot establish factual completeness. Latency measures individual previews and excludes browser rendering, persistence and provider handoff.

![Local evaluation showing 40 synthetic cases and 35 first-place article hits across 37 labelled cases.](../assets/support-evaluation.png)

## Persistence

[Alembic](../migrations/env.py) takes a PostgreSQL advisory lock while upgrading the schema. The API inserts missing fixtures on startup without clearing saved decisions. The [database store](../src/copilot/database.py) maintains a single handoff record per case. Competing approvals must win the initial insert before dispatch. Conditional updates prevent a late dispatch response from overwriting a completed callback.

See the [race-condition tests](../tests/test_handoff.py), [sidebar requests](../zendesk-app/src/app.ts) and [security model](security.md).

## AWS topology

![The HTTPS load balancer routes to separate web and API services. The migration task prepares PostgreSQL. Eligible drafts can call Bedrock.](../assets/platform-topology.svg)

The [Terraform configuration](../deploy/aws/main.tf) defines separate web and API services on ECS Fargate. Cognito handles the operator sign-in path. The sidebar and Jira callback use their own authenticated endpoints. RDS stores application state. Secrets Manager supplies credentials. [CloudWatch](../deploy/aws/observability.tf) monitors infrastructure and application failures.

The commissioned deployment was retired on 2 August 2026. Terraform validation checks configuration locally. It cannot verify a live account, image contents, tenant permissions or successful delivery. See [deployment prerequisites](operations.md#aws-release-sequence).
