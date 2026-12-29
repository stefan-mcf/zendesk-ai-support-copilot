# Zendesk AI Support Copilot

[![Validate](https://github.com/stefan-mcf/zendesk-ai-support-copilot/actions/workflows/validate.yml/badge.svg)](https://github.com/stefan-mcf/zendesk-ai-support-copilot/actions/workflows/validate.yml)

**Human review for AI-assisted support on AWS**

A support agent needs to decide whether a ticket has enough evidence for a reply, needs a specialist or contains material that should never reach a drafting model. The copilot retrieves approved guidance, applies routing rules and shows the agent the decision, sources and risk findings. It has no public reply action.

The local evaluation matched **all 40 expected routes** on a fixed synthetic set. The expected article ranked first in **35 of 37** labelled cases. Both misses involved a service outage. The incident rule caught both before generation.

[Run the demo](#run-the-synthetic-demo) · [Evaluation results](#retrieval-and-draft-quality) · [Engineering case study](docs/case-study.md) · [AWS architecture](docs/architecture.md#aws-topology)

## The support decision

A team reports HTTP 503 errors and asks exactly when service will return. In [case S3](data/support-cases.json#L81-L87), retrieval ranks a billing article ahead of the incident guide. The [risk checks](src/copilot/guardrails.py#L114-L130) flag a possible outage and a request for a restoration time. The [routing policy](src/copilot/service.py#L39-L59) marks the ticket for specialist review. The agent sees both findings and **no draft**.

![The local policy routes 28 synthetic tickets to private drafts, nine to specialists and three to a safety block. Only eligible drafts call a provider.](assets/support-routing.svg)

| Route | What the agent sees |
| :--- | :--- |
| **Draft** | A private, editable suggestion and its sources. The highest retrieval score must reach 0.18 and the ticket must clear the policy checks. |
| **Escalate** | The reason for specialist review. The copilot can withhold a draft because of an incident, an unsupported estimate, a financial threshold, insufficient evidence or a failed provider call. |
| **Block** | A safety finding for suspected instruction overrides, credentials, protected identifiers or payment card data. Blocking takes priority over escalation. |

## Run the synthetic demo

From the repository root, choose either path. Both use the same eight articles and 40 cases. No AWS, Zendesk or Jira account is required.

**Run the evaluation** with [uv](https://docs.astral.sh/uv/). The command writes a [case-by-case report](docs/architecture.md#evaluation-contract) to `output/golden-evaluation-report.json` and exits with a non-zero status if a required check fails.

```bash
uv run --frozen --python 3.12 copilot-evaluate --output output/golden-evaluation-report.json
```

**Open the review console** with Docker Compose. The stack starts PostgreSQL, runs Alembic, waits for the API to load its fixtures and serves the console on [127.0.0.1:8080](http://127.0.0.1:8080).

```bash
docker compose up --build --detach --wait
```

Search for **S27** and select **Generate suggestion**. Compare the two deadlines in the draft with article A7, then open **Decision history** to see the request ID. Try **S3** for escalation and **S4** for blocking. Under **Evaluation**, select **Run evaluation** to inspect all 40 decisions.

![Case S27 in the running React console. The private draft cites article A7 and distinguishes link expiry from file retention.](assets/support-review.png)

Run `make smoke` to verify the web bundle, three routes, audit records, evaluation and metrics. Stop the stack with `docker compose down`. The database volume retains the decisions. The [operations guide](docs/operations.md) also covers the in-memory setup and local checks.

## Retrieval and draft quality

The [retriever](src/copilot/retrieval.py) ranks up to three chunks using distinct query terms and cosine similarity over 128 signed token features. Ranking runs in memory. PostgreSQL stores the vectors with pgvector. The score measures text similarity and has no probability calibration.

### Export retention in case S27

The [ticket](data/support-cases.json#L273-L279) asks how long a completed export stays available. The first draft cited [article A7](data/support-cases.json#L49-L54) but gave only the **24-hour expiry of the download link**. The file itself remains available for **30 days**.

The local provider now copies the complete approved passage. The [regression test](tests/test_api.py#L189-L201) checks that the draft includes the retention period. A correct citation alone would have let the original answer pass.

### Evaluation results

| Check | Local result on the fixed set |
| :--- | :--- |
| **Route selection** | 40 of 40 matched the expected action. All 40 required review. |
| **Article ranking** | 35 of 37 ranked an expected article first. All expected articles appeared within the first three results for all 37 labelled cases. |
| **Risk detection** | All expected tags appeared in the 15 cases with risk labels. Cases without labels receive no recall credit. |
| **Draft citations** | All 28 drafts cited the expected article and used only retrieved article IDs. |
| **Withheld drafts** | None of the 12 escalated or blocked cases contained a draft. The configured redaction rules found no matches in generated text. |

The [two ranking misses](docs/architecture.md#retrieval-contract) were S3 and S38. In both cases the incident guide ranked second and the policy withheld the draft.

[Evaluation screen](assets/support-evaluation.png) · [Scoring rules](src/copilot/evaluation.py) · [Evaluation tests](tests/test_evaluation.py)

These are regression results on known examples. Citation checks cannot establish that every sentence is correct. The local provider uses a deterministic extract from the article. The [Bedrock adapter](src/copilot/model_provider.py) supports hosted generation with a separate evaluation path.

## Engineering escalation

During controlled commissioning, a synthetic Zendesk ticket needed a Jira task. The first automation rule expected an issue to exist before it could create one. A second failure appeared when a Zendesk trigger changed the tags before verification completed.

The [case study](docs/case-study.md#failure-found-during-commissioning) traces the repair. A verified tag-only retry completed the handoff without adding another note. The duplicate check found **one Jira task, KAN-3**, and Zendesk recorded **zero public comments**.

![A human approves the ticket, Zendesk records a private note and tag, Jira creates KAN-3 and the API verifies the returned issue key.](assets/engineering-handoff.svg)

This was a controlled provider test. The AWS deployment was retired on **2 August 2026**. The local demo keeps provider writes disabled.

## Platform engineering

| Component | Implementation and verification |
| :--- | :--- |
| **Service startup**<br>[Compose](docker-compose.yml) | A separate migration task prepares an empty database before FastAPI seeds cases. The [smoke test](scripts/smoke.py) reads decisions back through Nginx. |
| **Decision trace**<br>[FastAPI](src/copilot/api/main.py) | Request IDs connect responses to audit events and structured logs. Prometheus records request counts and duration by route. |
| **Concurrent approvals**<br>[Handoff service](src/copilot/handoff.py) | An atomic claim protects outbound dispatch. [Concurrency tests](tests/test_handoff.py) cover competing approvals and a Jira callback that arrives before dispatch returns. |
| **Cloud delivery**<br>[Terraform](deploy/aws/main.tf) | The [AWS design](docs/architecture.md#aws-topology) separates web, API and migration tasks, with Cognito, encrypted RDS, Secrets Manager and [CloudWatch alarms](deploy/aws/observability.tf). |
| **Release checks**<br>[GitHub Actions](.github/workflows/validate.yml) | Python tests, two TypeScript builds, synthetic evaluation, Terraform validation and the Compose smoke test run independently of live providers. |

## Evidence and reuse

The repository documents an internal engineering project using synthetic data. The results cover the stated test cases and controlled commissioning only. There are no measured customer outcomes, cost savings or model training claims.

[Security model](docs/security.md) · [Commissioning record](docs/case-study.md#commissioning-result) · [Proprietary licence](LICENSE)
