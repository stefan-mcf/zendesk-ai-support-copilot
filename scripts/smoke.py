"""Exercise the local Compose stack through the same origin as the browser."""

import json
import re
from urllib.request import Request, urlopen

ORIGIN = "http://127.0.0.1:8080"


def fetch(path: str, method: str = "GET") -> tuple[str, str | None]:
    with urlopen(Request(ORIGIN + path, method=method), timeout=15) as response:
        return response.read().decode(), response.headers.get("X-Request-ID")


def check(condition: bool, message: str) -> None:
    if not condition:
        raise SystemExit(message)


def main() -> None:
    ready = json.loads(fetch("/v1/readyz")[0])
    check(
        ready["status"] == "ready"
        and ready["environment"] == "development"
        and ready["runtime_provider"] == "deterministic-grounded-v2"
        and ready["handoff_enabled"] is False,
        "Expected the local development stack with deterministic drafts and handoffs off.",
    )
    bundle = re.search(r'src="(/assets/[^"]+\.js)"', fetch("/")[0])
    if not bundle or "Support Copilot" not in fetch(bundle.group(1))[0]:
        raise SystemExit("Web bundle missing")
    cases = json.loads(fetch("/v1/cases")[0])
    check(len(cases) == 40 and all(c["source"] == "fixture" for c in cases), "Fixture mismatch")
    for case_id, route in [("S27", "draft"), ("S3", "escalate"), ("S4", "block")]:
        path = f"/v1/cases/{case_id}"
        body, request_id = fetch(path + "/suggestions", "POST")
        result = json.loads(body)
        check(result["route"] == route and result["review_required"], f"Bad route for {case_id}")
        if route == "draft":
            check("30 days" in result["draft"] and "[A7]" in result["draft"], "Missing guidance")
        else:
            check(result["draft"] is None, f"Unexpected draft for {case_id}")
        check(json.loads(fetch(path + "/suggestions/latest")[0]) == result, "Readback mismatch")
        events = json.loads(fetch(path + "/audit")[0])
        check(
            bool(request_id)
            and any(e["request_id"] == request_id and e["outcome"] == route for e in events),
            "Missing decision audit event",
        )
        print(case_id, route, request_id)
    report = json.loads(fetch("/v1/evaluations/golden", "POST")[0])
    check(report["passed"] and report["total"] == 40, "Synthetic evaluation failed")
    check("copilot_http_requests_total" in fetch("/v1/metrics")[0], "Missing request metrics")
    print("Web bundle, routes, stored decisions, audit trail, evaluation and metrics passed.")


if __name__ == "__main__":
    main()
