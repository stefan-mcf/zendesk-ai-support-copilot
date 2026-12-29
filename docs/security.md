# Security model

## Response boundary

There is no endpoint that publishes a customer reply. A generated draft is private, and `review_required` is true for every route.

## Engineering escalation

The private engineering handoff is the only provider write path. The service requires handoffs to be enabled, separate sidebar and callback tokens and a positive Zendesk ticket ID on the allowlist. A human must approve a stored `escalate` suggestion for that case. The service then claims the handoff atomically before dispatch.

The Zendesk action is limited to a private note and escalation tag. Jira completion is accepted through a protected callback and is idempotent.

## Sensitive content

The policy layer detects credentials, authentication tokens, government identifiers, payment card patterns and contact details. Blocked cases receive no generated draft. These checks do not remove the original ticket from storage or the operator view. Use synthetic inputs for the demo.

## Authentication and secrets

Local development can run without authentication on loopback interfaces. Production rejects development auth and requires bearer or ALB OIDC configuration plus a database connection.

Supply provider credentials at runtime. Configuration examples use placeholders. Historical screenshots can show test account names, ticket numbers and tenant details. Never use those examples as deployment settings.

## Data boundary

The included evaluation data is synthetic. Production use requires an approved knowledge collection, retention policy, access review and tenant-specific threat assessment.
