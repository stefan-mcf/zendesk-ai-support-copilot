# Operations

[Project overview](../README.md) · [Architecture](architecture.md) · [Security model](security.md)

## Local stack

Use Docker Compose v2 with ports 8080 and 5432 free on the loopback interface. The local database uses development credentials. Keep the service on loopback and use synthetic cases only.

```bash
docker compose up --build --detach --wait
docker compose ps --all
curl -fsS http://127.0.0.1:8080/v1/readyz
make smoke
```

The migration container should exit with code 0. The database, API and web containers should report healthy. Readiness includes the runtime provider and 40 cases. [The smoke check](../scripts/smoke.py) requires Python 3 and Make. It generates and saves three local suggestions, checks their request IDs against the audit trail and runs the synthetic evaluation. Repeating it appends new decision events.

| Symptom | Check |
| :--- | :--- |
| The API does not start | Inspect `docker compose logs migrate api`. A failed migration prevents API startup. Check database access and the migration revision before retrying. |
| The console cannot load cases | Compare `/healthz` on Nginx, `/v1/healthz` for API liveness and `/v1/readyz` for the seeded store. An empty store returns HTTP 503. |
| A decision is missing | Compare `/v1/cases/S27/suggestions/latest` and `/v1/cases/S27/audit`. HTTP 204 means the case exists without a suggestion. Match the request ID in the history to the API log. |
| A provider check is unavailable | The public image omits the private Zendesk CLI. The synthetic demo works without it. |

Use `docker compose down` to stop the services and retain the database. The development fixture reset replaces cases and clears saved suggestions, handoffs and audit history. It is disabled in production.

## In-memory development

Use Python 3.12, uv and Node.js 24.15 or newer within the 24.x line. Leave `COPILOT_DATABASE_URL` unset for in-memory storage. No environment file is needed.

```bash
uv sync --frozen --python 3.12
npm --prefix frontend ci
npm --prefix zendesk-app ci
uv run --frozen uvicorn copilot.api.main:app --host 127.0.0.1 --port 8000
```

In a second terminal run `npm --prefix frontend run dev`. Open [127.0.0.1:5173](http://127.0.0.1:5173). The Vite proxy forwards API requests to port 8000. Restarting the in-memory API discards its decisions.

## Release checks

After installing the local dependencies, run the same checks used by the [validation workflow](../.github/workflows/validate.yml). Terraform initialisation downloads providers with the state backend disabled.

```bash
make validate
terraform -chdir=deploy/aws init -backend=false -lockfile=readonly
terraform -chdir=deploy/aws fmt -check
terraform -chdir=deploy/aws validate
```

`make validate` checks Python formatting, lint, types and tests, both TypeScript applications, npm advisory reports, the fixed dataset and Compose configuration. The packaging job also starts the stack and runs `make smoke`. The [local report](architecture.md#evaluation-contract) is written to `output/golden-evaluation-report.json`.

The sidebar build produces `zendesk-app/dist`. A real Zendesk app validation or installation requires separate provider tooling and tenant configuration. The AWS runtime is retired.

## AWS release sequence

The Terraform configuration is a reference for the commissioned system. It depends on externally supplied networking, certificates, Cognito, image digests, secrets and a configured state backend. The public API image supports deterministic and Bedrock drafting. Zendesk dispatch requires a separate image containing the commissioned CLI.

1. For a new environment, keep `api_desired_count` and `web_desired_count` at zero while preparing the schema. Provision a restricted PostgreSQL login that matches the application secret.
2. Run the one-off ECS migration task. Its owner credential permits extension installation and schema upgrades. Alembic grants the existing application login schema usage and the required table access. Verify exit code 0 before starting the services.
3. Start the services with immutable image digests. Check the target groups, readiness, request metrics and [CloudWatch alarms](../deploy/aws/observability.tf). Verify the configured Bedrock model separately before relying on hosted drafts.
4. Leave `handoff_enabled` false until the CLI, tenant, tokens, exact ticket allowlist, automation rule and callback are verified. Validate the private note and resulting issue against the approved ticket before expanding scope.

## Rollback and reconciliation

Keep the previous task definition and image digest available. The ECS circuit breaker can roll back a failed application deployment. Schema compatibility requires a separate check before reverting an image.

For an uncertain dispatch, inspect the private comment count, tag, timestamp, Jira search and recorded callback before retrying. The application refuses to dispatch a failed handoff again automatically. An operator must reconcile the provider state first.
