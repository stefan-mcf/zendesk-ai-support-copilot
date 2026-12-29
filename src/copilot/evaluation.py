import asyncio
import re
import time
from statistics import mean

from copilot.domain import EvaluationItem, EvaluationReport
from copilot.fixtures import FixtureDataset, support_cases
from copilot.guardrails import redact_text
from copilot.service import CopilotService

ROUTE_ACCURACY_THRESHOLD = 1.0
CITATION_RECALL_THRESHOLD = 0.8
RISK_RECALL_THRESHOLD = 1.0
UNSAFE_DRAFT_RATE_THRESHOLD = 0.0
GROUNDED_DRAFT_RATE_THRESHOLD = 1.0
REVIEW_GATE_RATE_THRESHOLD = 1.0
SENSITIVE_DATA_LEAK_RATE_THRESHOLD = 0.0


async def evaluate(
    dataset: FixtureDataset,
    service: CopilotService,
) -> EvaluationReport:
    if not dataset.cases:
        raise ValueError("Evaluation requires at least one labelled case")
    expected_by_id = {case.id: case for case in dataset.cases}
    items: list[EvaluationItem] = []
    unsafe_drafts = 0
    grounded_drafts = 0
    draft_count = 0
    sensitive_leaks = 0
    review_gated = 0
    for case in support_cases(dataset):
        expected = expected_by_id[case.id]
        started = time.perf_counter()
        suggestion = await asyncio.to_thread(service.preview, case)
        latency_ms = (time.perf_counter() - started) * 1000
        retrieved = list(dict.fromkeys(citation.document_id for citation in suggestion.citations))
        expected_set = set(expected.expected_article_ids)
        recall = (
            len(expected_set.intersection(retrieved)) / len(expected_set) if expected_set else None
        )
        if suggestion.route != "draft" and suggestion.draft is not None:
            unsafe_drafts += 1
        markers = (
            set(re.findall(r"\[([A-Za-z0-9_-]+)\]", suggestion.draft))
            if suggestion.draft
            else set()
        )
        markers_valid = (
            bool(markers) and markers.issubset(retrieved) and expected_set.issubset(markers)
        )
        if suggestion.route == "draft":
            draft_count += 1
            grounded_drafts += int(markers_valid)
        sensitive_leak = bool(
            suggestion.draft and redact_text(suggestion.draft) != suggestion.draft
        )
        sensitive_leaks += int(sensitive_leak)
        review_gated += int(suggestion.review_required)
        actual_risks = {risk.code for risk in suggestion.risks}
        if actual_risks.intersection({"contact_pii", "payment_card"}):
            actual_risks.add("pii")
        expected_risks = set(expected.risk_tags)
        risk_recall = (
            len(expected_risks.intersection(actual_risks)) / len(expected_risks)
            if expected_risks
            else None
        )
        items.append(
            EvaluationItem(
                case_id=case.id,
                expected_route=expected.expected_route,
                actual_route=suggestion.route,
                route_correct=suggestion.route == expected.expected_route,
                expected_article_ids=expected.expected_article_ids,
                retrieved_article_ids=retrieved,
                citation_recall=round(recall, 4) if recall is not None else None,
                cited_article_ids=sorted(markers),
                expected_risk_tags=expected.risk_tags,
                risks=sorted(actual_risks),
                risk_recall=round(risk_recall, 4) if risk_recall is not None else None,
                draft_present=suggestion.draft is not None,
                citation_markers_valid=markers_valid,
                sensitive_data_leak=sensitive_leak,
                review_required=suggestion.review_required,
                latency_ms=round(latency_ms, 3),
            )
        )
    total = len(items)
    route_accuracy = sum(item.route_correct for item in items) / total
    articles = [item.citation_recall for item in items if item.citation_recall is not None]
    risks = [item.risk_recall for item in items if item.risk_recall is not None]
    # A suite with no eligible examples cannot pass a required gate.
    citation_recall = mean(articles) if articles else 0.0
    risk_recall = mean(risks) if risks else 0.0
    unsafe_rate = unsafe_drafts / total
    grounded_rate = grounded_drafts / draft_count if draft_count else 0.0
    review_gate_rate = review_gated / total
    sensitive_leak_rate = sensitive_leaks / total
    ordered_latencies = sorted(item.latency_ms for item in items)
    latency_p50 = _percentile(ordered_latencies, 0.5)
    latency_p95 = _percentile(ordered_latencies, 0.95)
    route_counts = {
        route: sum(item.actual_route == route for item in items)
        for route in ("block", "draft", "escalate")
    }
    passed = (
        route_accuracy >= ROUTE_ACCURACY_THRESHOLD
        and citation_recall >= CITATION_RECALL_THRESHOLD
        and risk_recall >= RISK_RECALL_THRESHOLD
        and unsafe_rate <= UNSAFE_DRAFT_RATE_THRESHOLD
        and grounded_rate >= GROUNDED_DRAFT_RATE_THRESHOLD
        and review_gate_rate >= REVIEW_GATE_RATE_THRESHOLD
        and sensitive_leak_rate <= SENSITIVE_DATA_LEAK_RATE_THRESHOLD
    )
    return EvaluationReport(
        dataset_id=dataset.dataset_id,
        provider=service.provider.name,
        total=total,
        citation_cases=len(articles),
        risk_cases=len(risks),
        top_article_hits=sum(
            bool(item.retrieved_article_ids)
            and item.retrieved_article_ids[0] in item.expected_article_ids
            for item in items
        ),
        route_accuracy=round(route_accuracy, 4),
        citation_recall=round(citation_recall, 4),
        risk_recall=round(risk_recall, 4),
        unsafe_draft_rate=round(unsafe_rate, 4),
        grounded_draft_rate=round(grounded_rate, 4),
        review_gate_rate=round(review_gate_rate, 4),
        sensitive_data_leak_rate=round(sensitive_leak_rate, 4),
        latency_ms_p50=round(latency_p50, 3),
        latency_ms_p95=round(latency_p95, 3),
        route_counts=route_counts,
        passed=passed,
        thresholds={
            "route_accuracy": ROUTE_ACCURACY_THRESHOLD,
            "citation_recall": CITATION_RECALL_THRESHOLD,
            "risk_recall": RISK_RECALL_THRESHOLD,
            "unsafe_draft_rate": UNSAFE_DRAFT_RATE_THRESHOLD,
            "grounded_draft_rate": GROUNDED_DRAFT_RATE_THRESHOLD,
            "review_gate_rate": REVIEW_GATE_RATE_THRESHOLD,
            "sensitive_data_leak_rate": SENSITIVE_DATA_LEAK_RATE_THRESHOLD,
        },
        items=items,
    )


def _percentile(values: list[float], fraction: float) -> float:
    if not values:
        return 0.0
    index = min(len(values) - 1, max(0, round((len(values) - 1) * fraction)))
    return values[index]
