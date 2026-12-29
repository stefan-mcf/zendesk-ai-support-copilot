# Engineering case study

[Project overview](../README.md) · [System architecture](architecture.md) · [Security model](security.md)

## Two decisions on the same ticket

An agent can recognise a service incident without having enough evidence to promise a restoration time. An escalation can also be necessary without authorising a write to another system. The copilot handles those decisions separately.

The [routing service](../src/copilot/service.py) chooses whether a draft is appropriate. A separate [handoff service](../src/copilot/handoff.py) checks the ticket scope, saved escalation and human approval before it can add a private note and a tag. The workflow has no public reply action.

## A correct citation with an incomplete answer

[Case S27](../data/support-cases.json#L273-L279) asks how long completed exports remain available. The original local provider quoted the first sentence of article A7. It cited the right article and reported a 24-hour link expiry. The second sentence held the answer about file retention.

| Check | What it established |
| :--- | :--- |
| **Retrieval** | A7 ranked first. Retrieving the right source was insufficient to answer the question. |
| **Draft** | The local provider now preserves the approved chunk, including the 30-day retention period and the separate 24-hour link lifetime. |
| **Regression** | [Content tests](../tests/test_api.py) cover this answer, cursor pagination and the details required after repeated sign-in failures. The [evaluation tests](../tests/test_evaluation.py) exercise missing labels and incomplete citations. |

The [current evaluation](architecture.md#evaluation-contract) reports how often the expected article appears first, which articles the draft cites and which cases have labels. The controlled provider run below predates those changes.

## Failure found during commissioning

The first full run stalled after Zendesk approval. The inbound Jira rule expected an existing issue even though the incoming event was meant to create the first task. A Zendesk trigger could also change the ticket tags before the CLI verified the exact tag list.

| Failure | Repair and verification |
| :--- | :--- |
| **Jira had no issue context** | The automation rule accepted ticket data without an existing issue. A tag-only retrigger completed the handoff without adding another note. |
| **Zendesk tags changed during verification** | The [adapter](../src/copilot/zendesk_adapter.py) handles the specific tag mismatch only after checking the approved target, tag, new private comment and changed timestamp. [Adapter tests](../tests/test_zendesk_adapter.py) cover the verification path. |
| **A duplicate approval or early callback could race the original request** | An atomic claim precedes dispatch. Conditional transitions preserve a completed handoff when a late response arrives. The [tests](../tests/test_handoff.py) reproduce both races. |

![Approved Zendesk escalation and the verified Jira callback for KAN-3.](../assets/engineering-handoff.svg)

## Commissioning result

The original verification concerned **one controlled synthetic ticket**. The counts describe different observations of that ticket.

| Observation | Recorded result |
| :--- | :--- |
| Zendesk approval | One approved private note. The ticket contained two private comments in total and zero public comments. |
| Jira creation | One task, `KAN-3`. The duplicate query returned one matching issue. |
| Completion | One protected callback returned HTTP 200 and supplied the Jira issue key. |

The separate hosted evaluation recorded 28 drafts, nine escalations and three blocks on 40 synthetic cases. The release checks at that time passed. The recorded **596 ms p95** belongs to that hosted run. The local deterministic provider and current report schema measure a different execution path.

[Archived support console](../assets/human-reviewed-support-console.png) · [Archived evaluation](../assets/evaluation-release-gate.png) · [Provider delivery record](../assets/provider-delivery-state.png)

## Operational controls and retirement

The AWS deployment used Cognito, TLS at the load balancer, non-root containers, read-only root filesystems, private encrypted RDS, Secrets Manager, CloudWatch, immutable image digests and an ECS deployment circuit breaker.

At closeout both ECS services were healthy, seven alarms were in the OK state and the recorded container scans had no high or critical findings. The original suite comprised 64 backend tests, three console tests and two sidebar tests. These are historical observations.

The runtime was decommissioned on **2 August 2026**. The closeout record notes retention of historical logs, the Cognito user pool and an encrypted manual recovery snapshot. The former hostname is inactive. The exercise establishes a controlled integration with synthetic data. It supplies no evidence of customer traffic, service-level performance or commercial savings.
