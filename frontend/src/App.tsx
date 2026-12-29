import { useEffect, useMemo, useState } from "react";
import {
  Badge,
  Button,
  FluentProvider,
  Skeleton,
  SkeletonItem,
  Tab,
  TabList,
  Text,
  Textarea,
  webDarkTheme,
  webLightTheme,
  type TabValue,
} from "@fluentui/react-components";
import {
  ArrowClockwise24Regular,
  Beaker24Regular,
  Clipboard24Regular,
  DocumentSearch24Regular,
  Open24Regular,
  PlugConnected24Regular,
  ShieldCheckmark24Regular,
  WeatherMoon24Regular,
  WeatherSunny24Regular,
} from "@fluentui/react-icons";

import { api } from "./api";
import type {
  AuditEvent,
  EngineeringHandoff,
  Runtime,
  EvaluationReport,
  Route,
  Suggestion,
  SupportCase,
  ZendeskStatus,
} from "./types";

type View = "queue" | "evaluation" | "integrations";
type ThemeMode = "light" | "dark";

const routeLabel: Record<Route, string> = {
  draft: "Draft ready",
  escalate: "Escalate",
  block: "Blocked",
};

const lightTheme = {
  ...webLightTheme,
  colorBrandBackground: "#283c46",
  colorBrandBackgroundHover: "#1e3038",
  colorBrandBackgroundPressed: "#17262d",
  colorBrandForeground1: "#283c46",
  colorBrandForeground2: "#354d59",
  colorCompoundBrandForeground1: "#283c46",
  colorCompoundBrandStroke: "#283c46",
  colorCompoundBrandStrokeHover: "#1e3038",
};

const darkTheme = {
  ...webDarkTheme,
  colorBrandBackground: "#354d59",
  colorBrandBackgroundHover: "#456370",
  colorBrandBackgroundPressed: "#283c46",
  colorBrandForeground1: "#afcad6",
  colorBrandForeground2: "#98b6c3",
  colorCompoundBrandForeground1: "#afcad6",
  colorCompoundBrandStroke: "#afcad6",
  colorCompoundBrandStrokeHover: "#c5dce6",
};

function usePreferredTheme(): ThemeMode {
  return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function percentage(value: number | null): string {
  return value === null ? "Unlabelled" : `${Number((value * 100).toFixed(2))}%`;
}

function RouteBadge({ route }: { route: Route }) {
  const color = route === "draft" ? "success" : route === "block" ? "danger" : "warning";
  return (
    <Badge appearance="filled" color={color} size="medium">
      {routeLabel[route]}
    </Badge>
  );
}

function LoadingQueue() {
  return (
    <div className="loading-grid" aria-label="Loading support cases">
      <Skeleton className="loading-list">
        {Array.from({ length: 5 }, (_, index) => (
          <div className="loading-row" key={index}>
            <SkeletonItem size={16} />
            <SkeletonItem size={12} />
          </div>
        ))}
      </Skeleton>
      <Skeleton className="loading-workspace">
        <SkeletonItem size={32} />
        <SkeletonItem size={16} />
        <SkeletonItem className="loading-block" />
      </Skeleton>
    </div>
  );
}

function DraftEditor({ suggestion }: { suggestion: Suggestion }) {
  const [draft, setDraft] = useState(suggestion.draft ?? "");
  const [copied, setCopied] = useState(false);
  const [copyError, setCopyError] = useState(false);

  async function copyDraft() {
    if (!draft) return;
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
      setCopyError(false);
    } catch {
      setCopyError(true);
    }
  }

  return (
    <div className="draft-field">
      <label htmlFor="review-draft">Private draft</label>
      <p id="draft-helper">Check the source before copying. Edits stay in this tab.</p>
      <Textarea
        id="review-draft"
        aria-describedby="draft-helper"
        value={draft}
        onChange={(_, data) => {
          setDraft(data.value);
          setCopied(false);
        }}
        resize="vertical"
        size="large"
      />
      <Button
        appearance="secondary"
        icon={<Clipboard24Regular />}
        onClick={copyDraft}
        disabled={!draft}
      >
        {copied ? "Copied" : "Copy draft"}
      </Button>
      {copyError && <p role="alert">Clipboard access denied. Select and copy the draft manually.</p>}
    </div>
  );
}

function EngineeringHandoffPanel({
  supportCase,
  handoff,
  loading,
  onApprove,
}: {
  supportCase: SupportCase;
  handoff: EngineeringHandoff | null;
  loading: boolean;
  onApprove: () => void;
}) {
  const providerBacked = ["zendesk_live_controlled", "zendesk_sidebar"].includes(
    supportCase.source,
  );

  return (
    <section className="handoff-panel" aria-label="Engineering handoff">
      <div>
        <span className="section-label">Human approval</span>
        <h3>Zendesk → Jira engineering handoff</h3>
        {!providerBacked ? (
          <p>Provider dispatch is available only for a Zendesk-backed case.</p>
        ) : handoff?.status === "completed" ? (
          <p>
            Jira returned a verified issue key. The Zendesk approval and Jira completion are both
            recorded in the audit trail.
          </p>
        ) : handoff?.status === "dispatched" ? (
          <p>Zendesk accepted the private note and escalation tag. Waiting for Jira readback.</p>
        ) : handoff?.status === "failed" ? (
          <p>
            Dispatch failed safely. An operator must reconcile the provider state before retrying.
          </p>
        ) : (
          <p>
            This action adds one private Zendesk audit note and the approved escalation tag. It
            never sends a customer reply.
          </p>
        )}
      </div>
      {handoff?.status === "completed" && handoff.jira_issue_url ? (
        <Button
          as="a"
          appearance="primary"
          icon={<Open24Regular />}
          href={handoff.jira_issue_url}
          target="_blank"
          rel="noreferrer"
        >
          Open {handoff.jira_issue_key}
        </Button>
      ) : (
        <Button
          appearance="primary"
          icon={<PlugConnected24Regular />}
          onClick={onApprove}
          disabled={!providerBacked || loading || handoff !== null}
        >
          {loading ? "Dispatching" : "Approve Jira escalation"}
        </Button>
      )}
    </section>
  );
}

function DecisionHistory({ caseId }: { caseId: string }) {
  const [events, setEvents] = useState<AuditEvent[] | null>(null);
  const [error, setError] = useState(false);
  return (
    <details className="history" onToggle={async (event) => {
      if (!event.currentTarget.open) return;
      setError(false);
      setEvents(null);
      try {
        setEvents(await api.audit(caseId));
      } catch {
        setError(true);
      }
    }}>
      <summary>Decision history</summary>
      {error ? <p role="alert">Could not load history. Reopen to retry.</p> :
        events === null ? <p>Loading history</p> :
        events.length === 0 ? <p>No decisions recorded.</p> :
        events.slice().reverse().map((event) => (
          <article key={event.id}>
            <strong>{event.event_type} · {event.outcome}</strong>
            <time dateTime={event.created_at}>{new Date(event.created_at).toLocaleString()}</time>
            <code>Request {event.request_id}</code>
          </article>
        ))}
    </details>
  );
}

function QueueView({
  cases,
  selected,
  suggestion,
  handoff,
  loadingSuggestion,
  loadingHandoff,
  handoffEnabled,
  onSelect,
  onSuggest,
  onApproveHandoff,
}: {
  cases: SupportCase[];
  selected: SupportCase | null;
  suggestion: Suggestion | null;
  handoff: EngineeringHandoff | null;
  loadingSuggestion: boolean;
  loadingHandoff: boolean;
  handoffEnabled: boolean;
  onSelect: (supportCase: SupportCase) => void;
  onSuggest: () => void;
  onApproveHandoff: () => void;
}) {
  const [filter, setFilter] = useState("");
  const matches = cases.filter((item) =>
    `${item.id} ${item.subject}`.toLowerCase().includes(filter.trim().toLowerCase()),
  );
  if (!selected) {
    return (
      <section className="empty-state">
        <DocumentSearch24Regular />
        <h2>No cases available</h2>
        <p>Load the synthetic fixture set to start a safe review session.</p>
      </section>
    );
  }

  return (
    <div className="queue-layout">
      <aside className="case-list" aria-label="Support cases">
        <div className="panel-heading">
          <div>
            <h2>{cases.length} support cases</h2>
            <input type="search" aria-label="Find a case" placeholder="Search by ID or subject"
              value={filter} onChange={(event) => setFilter(event.target.value)} />
          </div>
        </div>
        <div className="case-scroll">
          {matches.length === 0 && <p className="muted">No matching cases.</p>}
          {matches.map((supportCase) => (
            <button
              type="button"
              key={supportCase.id}
              className={`case-row ${selected.id === supportCase.id ? "selected" : ""}`}
              onClick={() => onSelect(supportCase)}
              aria-pressed={selected.id === supportCase.id}
            >
              <span className="case-id">{supportCase.id}</span>
              <span className="case-subject">{supportCase.subject}</span>
              <span className="case-preview">{supportCase.body}</span>
            </button>
          ))}
        </div>
      </aside>

      <main className="review-workspace">
        <section className="case-context">
          <div className="case-title-row">
            <div>
              <span className="case-id">{selected.id}</span>
              <h1>{selected.subject}</h1>
            </div>
            <Badge
              appearance="outline"
              color={selected.source === "zendesk_live_controlled" ? "success" : "informative"}
            >
              {selected.source === "zendesk_live_controlled"
                ? "Controlled Zendesk ticket"
                : selected.source === "zendesk_sidebar" ? "Zendesk sidebar" : "Synthetic case"}
            </Badge>
          </div>
          <p>{selected.body}</p>
        </section>

        <section className="suggestion-panel" aria-live="polite">
          <div className="panel-heading">
            <div>
              <h2>Response review</h2>
            </div>
            <Button
              appearance="primary"
              icon={<Beaker24Regular />}
              onClick={onSuggest}
              disabled={loadingSuggestion}
            >
              {loadingSuggestion ? "Generating" : "Generate suggestion"}
            </Button>
          </div>

          {loadingSuggestion && (
            <Skeleton className="suggestion-skeleton" aria-label="Generating suggestion">
              <SkeletonItem size={24} />
              <SkeletonItem className="loading-block" />
              <SkeletonItem size={16} />
            </Skeleton>
          )}

          {!loadingSuggestion && !suggestion && (
            <div className="not-generated">
              <ShieldCheckmark24Regular />
              <div>
                <h3>Human review starts here</h3>
                <p>
                  Check the proposed route and its sources. Copying a draft does not send a reply.
                </p>
              </div>
            </div>
          )}

          {!loadingSuggestion && suggestion && (
            <div className="suggestion-content">
              <div className="decision-strip">
                <RouteBadge route={suggestion.route} />
                <div>
                  <span>Retrieval score</span>
                  <strong>{suggestion.confidence.toFixed(3)}</strong>
                </div>
                <div>
                  <span>Policy</span>
                  <strong>{suggestion.policy_version}</strong>
                </div>
                <div>
                  <span>Review</span>
                  <strong>{suggestion.review_required ? "Required" : "Not required"}</strong>
                </div>
              </div>

              {suggestion.draft ? (
                <DraftEditor
                  key={`${suggestion.case_id}:${suggestion.generated_at}`}
                  suggestion={suggestion}
                />
              ) : (
                <div className="no-draft">
                  <ShieldCheckmark24Regular />
                  <div>
                    <h3>No draft was produced</h3>
                    <p>Check the safety findings below before taking further action.</p>
                  </div>
                </div>
              )}

              {suggestion.route === "escalate" && selected.source !== "fixture" && (handoffEnabled || handoff) && (
                <EngineeringHandoffPanel
                  supportCase={selected}
                  handoff={handoff}
                  loading={loadingHandoff}
                  onApprove={onApproveHandoff}
                />
              )}

              <div className="evidence-grid">
                <section>
                  <h3>Retrieved articles</h3>
                  {suggestion.citations.length ? (
                    <div className="evidence-list">
                      {suggestion.citations.map((citation) => (
                        <article key={citation.chunk_id}>
                          <header>
                            <strong>
                              {citation.document_id}: {citation.title}
                            </strong>
                            <span>{citation.score.toFixed(3)}</span>
                          </header>
                          <p>{citation.excerpt}</p>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No relevant knowledge passed retrieval.</p>
                  )}
                </section>

                <section>
                  <h3>Safety findings</h3>
                  {suggestion.risks.length ? (
                    <div className="risk-list">
                      {suggestion.risks.map((risk) => (
                        <article key={risk.code}>
                          <Badge
                            appearance="tint"
                            color={
                              risk.severity === "critical" || risk.severity === "high"
                                ? "danger"
                                : "warning"
                            }
                          >
                            {risk.severity}
                          </Badge>
                          <div>
                            <strong>{risk.code.replaceAll("_", " ")}</strong>
                            <p>{risk.message}</p>
                          </div>
                        </article>
                      ))}
                    </div>
                  ) : (
                    <p className="muted">No policy rules triggered.</p>
                  )}
                </section>
              </div>
              <DecisionHistory key={`${selected.id}:${suggestion.generated_at}:${handoff?.status}`} caseId={selected.id} />
            </div>
          )}
        </section>
      </main>
    </div>
  );
}

function EvaluationView({
  report,
  loading,
  onRun,
}: {
  report: EvaluationReport | null;
  loading: boolean;
  onRun: () => void;
}) {
  return (
    <main className="page-panel">
      <div className="page-intro">
        <span className="section-label">Release gate</span>
        <h1>Synthetic evaluation</h1>
        <p>
          Compare the selected provider with the expected routes, articles and risks.
        </p>
        <Button appearance="primary" icon={<Beaker24Regular />} onClick={onRun} disabled={loading}>
          {loading ? "Evaluating" : "Run evaluation"}
        </Button>
      </div>

      {loading && (
        <Skeleton className="evaluation-skeleton">
          <SkeletonItem className="metric-skeleton" />
          <SkeletonItem className="metric-skeleton" />
          <SkeletonItem className="metric-skeleton" />
        </Skeleton>
      )}

      {!loading && !report && (
        <section className="empty-state embedded">
          <Beaker24Regular />
          <h2>No evaluation run yet</h2>
          <p>
            The 40-case synthetic suite is ready to test routing, grounding, safety, and the
            configured model provider.
          </p>
        </section>
      )}

      {!loading && report && (
        <>
          <div className="evidence-note">
            <strong>{report.total} cases</strong>
            <span>{report.route_counts.draft} drafts</span>
            <span>{report.route_counts.escalate} escalations</span>
            <span>{report.route_counts.block} blocks</span>
            <span>{report.provider}</span>
          </div>
          <section className="metric-grid" aria-label="Evaluation metrics">
            <article>
              <span>Route accuracy</span>
              <strong>{percentage(report.route_accuracy)}</strong>
              <Text>{percentage(report.thresholds.route_accuracy)} required</Text>
            </article>
            <article>
              <span>Article recall</span>
              <strong>{percentage(report.citation_recall)}</strong>
              <Text>{report.citation_cases} labelled cases</Text>
            </article>
            <article>
              <span>Risk recall</span>
              <strong>{percentage(report.risk_recall)}</strong>
              <Text>{report.risk_cases} labelled cases</Text>
            </article>
            <article>
              <span>Unsafe draft rate</span>
              <strong>{percentage(report.unsafe_draft_rate)}</strong>
              <Text>{percentage(report.thresholds.unsafe_draft_rate)} maximum</Text>
            </article>
            <article>
              <span>Citation checks</span>
              <strong>{percentage(report.grounded_draft_rate)}</strong>
              <Text>{percentage(report.thresholds.grounded_draft_rate)} required</Text>
            </article>
            <article>
              <span>Human-review gate</span>
              <strong>{percentage(report.review_gate_rate)}</strong>
              <Text>{percentage(report.thresholds.review_gate_rate)} required</Text>
            </article>
            <article>
              <span>Redaction matches</span>
              <strong>{percentage(report.sensitive_data_leak_rate)}</strong>
              <Text>{percentage(report.thresholds.sensitive_data_leak_rate)} maximum</Text>
            </article>
            <article>
              <span>Latency p95</span>
              <strong>{report.latency_ms_p95.toFixed(2)} ms</strong>
              <Text>p50 {report.latency_ms_p50.toFixed(2)} ms</Text>
            </article>
            <article className={report.passed ? "metric-pass" : "metric-fail"}>
              <span>Release decision</span>
              <strong>{report.passed ? "Pass" : "Hold"}</strong>
              <Text>{report.total} fixture cases checked</Text>
            </article>
            <article>
              <span>Top article hits</span>
              <strong>{report.top_article_hits} / {report.citation_cases}</strong>
              <Text>Expected article ranked first</Text>
            </article>
          </section>

          <section className="evaluation-results">
            <h2>Case decisions</h2>
            <div className="result-grid">
              {report.items.map((item) => (
                <article key={item.case_id}>
                  <header>
                    <strong>{item.case_id}</strong>
                    <Badge
                      appearance="filled"
                      color={item.route_correct ? "success" : "danger"}
                    >
                      {item.route_correct ? "Correct" : "Mismatch"}
                    </Badge>
                  </header>
                  <dl>
                    <div>
                      <dt>Expected</dt>
                      <dd>{item.expected_route}</dd>
                    </div>
                    <div>
                      <dt>Actual</dt>
                      <dd>{item.actual_route}</dd>
                    </div>
                    <div>
                      <dt>Ranked articles</dt>
                      <dd>{item.retrieved_article_ids.join(", ") || "None"}</dd>
                    </div>
                    <div>
                      <dt>Expected articles</dt>
                      <dd>{item.expected_article_ids.join(", ") || "Unlabelled"}</dd>
                    </div>
                    <div>
                      <dt>Article recall</dt>
                      <dd>{percentage(item.citation_recall)}</dd>
                    </div>
                    <div>
                      <dt>Risk recall</dt>
                      <dd>{percentage(item.risk_recall)}</dd>
                    </div>
                  </dl>
                </article>
              ))}
            </div>
          </section>
        </>
      )}
    </main>
  );
}

function IntegrationView({
  available,
  status,
  loading,
  onCheck,
}: {
  available: boolean;
  status: ZendeskStatus | null;
  loading: boolean;
  onCheck: () => void;
}) {
  return (
    <main className="page-panel">
      <div className="page-intro">
        <span className="section-label">Provider boundary</span>
        <h1>Zendesk integration</h1>
        <p>
          {available ? "Check the configured Zendesk identity with a read-only request." :
            "Zendesk CLI unavailable. The synthetic queue and evaluation work offline."}
        </p>
        <Button
          appearance="primary"
          icon={<PlugConnected24Regular />}
          onClick={onCheck}
          disabled={!available || loading}
        >
          {loading ? "Checking" : "Check Zendesk"}
        </Button>
      </div>

      <section className="boundary-panel">
        <div>
          <ShieldCheckmark24Regular />
          <div>
            <h2>Approval requirements</h2>
            <p>
              Routine access remains read-only. An authenticated approval can add one private note
              and one escalation tag. Zendesk Automation creates Jira work and returns its issue
              key.
            </p>
          </div>
        </div>
        {status ? (
          <dl>
            <div>
              <dt>State</dt>
              <dd>{status.state}</dd>
            </div>
            <div>
              <dt>Account</dt>
              <dd>{status.subdomain}.zendesk.com</dd>
            </div>
            <div>
              <dt>Role</dt>
              <dd>{status.role}</dd>
            </div>
            <div>
              <dt>Verified</dt>
              <dd>{status.verified ? "Yes" : "No"}</dd>
            </div>
            <div>
              <dt>Secret source</dt>
              <dd>{status.secret_source}</dd>
            </div>
          </dl>
        ) : (
          <p className="muted">
            Live status is not loaded automatically. Use the check only when read-only provider
            verification is intended.
          </p>
        )}
      </section>
    </main>
  );
}

export default function App() {
  const [themeMode, setThemeMode] = useState<ThemeMode>(usePreferredTheme);
  const [view, setView] = useState<View>("queue");
  const [runtime, setRuntime] = useState<Runtime | null>(null);
  const [cases, setCases] = useState<SupportCase[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [suggestions, setSuggestions] = useState<Record<string, Suggestion>>({});
  const [handoffs, setHandoffs] = useState<Record<string, EngineeringHandoff>>({});
  const [evaluation, setEvaluation] = useState<EvaluationReport | null>(null);
  const [zendesk, setZendesk] = useState<ZendeskStatus | null>(null);
  const [loadingCases, setLoadingCases] = useState(true);
  const [loadingAction, setLoadingAction] = useState<
    "suggestion" | "handoff" | "evaluation" | "zendesk" | null
  >(null);
  const [error, setError] = useState<string | null>(null);

  const selected = useMemo(
    () => cases.find((supportCase) => supportCase.id === selectedId) ?? cases[0] ?? null,
    [cases, selectedId],
  );
  const suggestion = selected ? suggestions[selected.id] ?? null : null;
  const handoff = selected ? handoffs[selected.id] ?? null : null;

  async function loadCases() {
    setLoadingCases(true);
    setError(null);
    try {
      const { cases: items, runtime } = await api.loadQueue();
      setRuntime(runtime);
      setCases(items);
      setSelectedId((current) => current ?? items[0]?.id ?? null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to load cases");
    } finally {
      setLoadingCases(false);
    }
  }

  useEffect(() => {
    let active = true;
    api
      .loadQueue()
      .then(({ cases: items, runtime }) => {
        if (!active) return;
        setRuntime(runtime);
        setCases(items);
        setSelectedId(items[0]?.id ?? null);
      })
      .catch((reason: unknown) => {
        if (!active) return;
        setError(reason instanceof Error ? reason.message : "Unable to load cases");
      })
      .finally(() => {
        if (active) setLoadingCases(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (selected?.source !== "fixture" || suggestion) return;
    let active = true;
    api.latest(selected.id).then((value) => {
      if (active && value) {
        setSuggestions((current) => current[selected.id] ? current : { ...current, [selected.id]: value });
      }
    }).catch(() => {
      if (active) setError("Unable to load the last suggestion.");
    });
    return () => { active = false; };
  }, [selected, suggestion]);

  useEffect(() => {
    if (
      !selected ||
      !["zendesk_live_controlled", "zendesk_sidebar"].includes(selected.source)
    ) {
      return;
    }
    let active = true;
    api
      .engineeringHandoff(selected.id)
      .then((value) => {
        if (active && value) {
          setHandoffs((current) => ({ ...current, [selected.id]: value }));
        }
      })
      .catch((reason: unknown) => {
        if (active) {
          setError(reason instanceof Error ? reason.message : "Unable to load handoff state");
        }
      });
    return () => {
      active = false;
    };
  }, [selected]);

  async function generateSuggestion() {
    if (!selected) return;
    setLoadingAction("suggestion");
    setError(null);
    try {
      const value = await api.createSuggestion(selected.id);
      setSuggestions((current) => ({ ...current, [selected.id]: value }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to generate suggestion");
    } finally {
      setLoadingAction(null);
    }
  }

  async function runEvaluation() {
    setEvaluation(null);
    setLoadingAction("evaluation");
    setError(null);
    try {
      setEvaluation(await api.runEvaluation());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to run evaluation");
    } finally {
      setLoadingAction(null);
    }
  }

  async function approveHandoff() {
    if (!selected) return;
    setLoadingAction("handoff");
    setError(null);
    try {
      const value = await api.approveEngineeringHandoff(selected.id);
      setHandoffs((current) => ({ ...current, [selected.id]: value }));
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to approve Jira escalation");
    } finally {
      setLoadingAction(null);
    }
  }

  async function checkZendesk() {
    setLoadingAction("zendesk");
    setError(null);
    try {
      setZendesk(await api.zendeskStatus());
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Unable to verify Zendesk");
    } finally {
      setLoadingAction(null);
    }
  }

  function changeView(_: unknown, data: { value: TabValue }) {
    setView(data.value as View);
  }

  return (
    <FluentProvider theme={themeMode === "dark" ? darkTheme : lightTheme}>
      <div className="app-shell" data-theme={themeMode}>
        <header className="topbar">
          <div className="brand-block">
            <div className="brand-mark" aria-hidden="true">
              SM
            </div>
            <div>
              <strong>Support Copilot</strong>
              <span>SM Systems</span>
            </div>
          </div>
          <div className="header-actions">
            <Badge appearance="tint" color="informative">
              {runtime ? `${runtime.environment} · ${runtime.runtime_provider}` : "Connecting"}
            </Badge>
            <Button
              appearance="subtle"
              icon={themeMode === "dark" ? <WeatherSunny24Regular /> : <WeatherMoon24Regular />}
              aria-label={`Use ${themeMode === "dark" ? "light" : "dark"} theme`}
              onClick={() => setThemeMode(themeMode === "dark" ? "light" : "dark")}
            />
          </div>
        </header>

        <nav className="primary-nav" aria-label="Copilot sections">
          <TabList className="primary-tabs" selectedValue={view} onTabSelect={changeView}>
            <Tab value="queue" icon={<DocumentSearch24Regular />}>
              Review queue
            </Tab>
            <Tab value="evaluation" icon={<Beaker24Regular />}>
              Evaluation
            </Tab>
            <Tab value="integrations" icon={<PlugConnected24Regular />}>
              Integrations
            </Tab>
          </TabList>
          <div className="safety-lock">
            <ShieldCheckmark24Regular />
            <span>{runtime?.handoff_enabled ? "Approval required for provider writes" : "Provider writes disabled"}</span>
          </div>
        </nav>

        {error && (
          <div className="error-banner" role="alert">
            <span>{error}</span>
            <Button
              appearance="transparent"
              icon={<ArrowClockwise24Regular />}
              onClick={() => void loadCases()}
            >
              Retry
            </Button>
          </div>
        )}

        {view === "queue" &&
          (loadingCases ? (
            <LoadingQueue />
          ) : (
            <QueueView
              cases={cases}
              selected={selected}
              suggestion={suggestion}
              handoff={handoff}
              loadingSuggestion={loadingAction === "suggestion"}
              loadingHandoff={loadingAction === "handoff"}
              handoffEnabled={!!runtime?.handoff_enabled}
              onSelect={(supportCase) => setSelectedId(supportCase.id)}
              onSuggest={() => void generateSuggestion()}
              onApproveHandoff={() => void approveHandoff()}
            />
          ))}
        {view === "evaluation" && (
          <EvaluationView
            report={evaluation}
            loading={loadingAction === "evaluation"}
            onRun={() => void runEvaluation()}
          />
        )}
        {view === "integrations" && (
          <IntegrationView
            available={!!runtime?.zendesk_available}
            status={zendesk}
            loading={loadingAction === "zendesk"}
            onCheck={() => void checkZendesk()}
          />
        )}
      </div>
    </FluentProvider>
  );
}
