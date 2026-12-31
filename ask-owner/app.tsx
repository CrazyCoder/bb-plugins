// bb-plugin-ask-owner: the answer form (thread card and page) and the Decisions page.
import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { definePluginApp, Markdown, useBbNavigate, useRpc, useSettings, experimental_VoiceInputTextarea as VoiceInputTextarea } from "@get-bb/plugin-sdk/app";
import type { z } from "zod";
import type { Answer, Ask } from "./model";
import type { Decision, ownerInputs, rpcContract } from "./server";
import { MobilePanel, useMobileCard } from "./mobile";
import { pickStrings, type Strings } from "./strings";

const POLL_MS = 15_000;
const BASE = "/api/v1/plugins/ask-owner";

// The sidebar title is fixed when the app registers, so the language is read once before that.
const loadedLanguage: unknown = await fetch(`${BASE}/settings`, { signal: AbortSignal.timeout(3_000) })
  .then((r) => r.json())
  .then((b: { values?: { language?: unknown } }) => b.values?.language)
  .catch(() => undefined);

function useStrings(): Strings {
  return pickStrings(useSettings().values?.language ?? loadedLanguage);
}

const time = (t: Strings, ms: number) => new Date(ms).toLocaleString(t.locale, { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/** Owner-only actions go over HTTP routes, not rpc (see server.ts). */
async function ownerCall<K extends keyof typeof ownerInputs>(name: K, input: z.input<(typeof ownerInputs)[K]>): Promise<void> {
  const res = await fetch(`${BASE}/http/${name}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(input) });
  const body = (await res.json().catch(() => null)) as { ok?: boolean; error?: unknown } | null;
  if (!body?.ok) throw new Error(typeof body?.error === "string" ? body.error : `HTTP ${res.status}`);
}

/** Questions with option buttons; the recommended option is preselected and marked. */
function DecisionForm({ ask, busy, onSubmit, onCancel, collapse, error }: {
  ask: Ask;
  busy: boolean;
  onSubmit(a: Answer): void;
  onCancel?(): void;
  collapse?: () => void;
  error?: string | null;
}) {
  const t = useStrings();
  const formId = useId();
  const multiple = ask.questions.length > 1;
  const [voiceActive, setVoiceActive] = useState(() => ask.questions.map(() => false));
  const [choices, setChoices] = useState<(number | null)[]>(() => ask.questions.map((q) => q.recommended));
  const [comments, setComments] = useState<string[]>(() => ask.questions.map(() => ""));
  // Mount on first use, then hide so bb keeps recordings available for retry.
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const focusIndex = useRef<number | null>(null);
  function showComment(index: number, show: boolean) {
    focusIndex.current = show ? index : null;
    setExpanded((items) => ({ ...items, [index]: show }));
  }
  useLayoutEffect(() => {
    if (focusIndex.current === null) return;
    document.getElementById(`${formId}-comment-${focusIndex.current}`)?.querySelector("textarea")?.focus();
    focusIndex.current = null;
  }, [expanded, formId]);
  const commentLabels = choices.map((choice) => choice === null ? t.ownAnswer : t.optionalComment);
  const previews = comments.map((text) => text.trim().split(/\r?\n/, 1)[0]);
  const dictating = voiceActive.some(Boolean);
  const ready = !dictating && ask.questions.every((_, i) => choices[i] !== null || comments[i]!.trim());
  const fields = (
    <>
      {ask.context ? <div className="text-muted-foreground"><Markdown content={ask.context} /></div> : null}
      {ask.questions.map((q, i) => (
        <div key={i} data-question={i + 1} role="group" aria-labelledby={`${formId}-${i}`} className="flex min-w-0 flex-col gap-2">
          <div id={`${formId}-${i}`} className="font-medium">
            {multiple && (
              <h3 className="mb-2 flex items-center gap-3">
                <span className="rounded-md bg-foreground px-2 py-1 text-xs font-semibold text-background">{t.questionNumber(i + 1)}</span>
                <span className="h-px flex-1 bg-foreground/30" />
              </h3>
            )}
            <Markdown content={q.question} />
          </div>
          <div className="flex flex-col gap-2">
            {q.options.map((o, j) => {
              const n = j + 1;
              const on = choices[i] === n;
              return (
                <button
                  key={j}
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    setChoices((c) => c.map((x, k) => (k === i ? (on ? null : n) : x)));
                    if (on) showComment(i, true);
                  }}
                  className={`flex min-h-11 items-start gap-2 rounded-md border px-3 py-2 text-left ${on ? "border-foreground bg-muted" : "border-border hover:bg-muted"}`}
                >
                  <span
                    aria-hidden="true"
                    className={multiple
                      ? `mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full border text-xs font-bold ${on ? "border-foreground bg-foreground text-background" : "border-muted-foreground"}`
                      : "order-last w-4 shrink-0 text-center font-semibold"}
                  >
                    {on ? "✓" : null}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col gap-1">
                    <span className="flex flex-wrap items-baseline gap-x-2 gap-y-1 font-medium">
                      <span>{multiple ? o.label : `${n}. ${o.label}`}</span>
                      {n === q.recommended ? <span className={`rounded px-1.5 py-0.5 text-[11px] ${multiple ? "bg-foreground/10" : "bg-foreground text-background"}`}>{t.recommended}</span> : null}
                    </span>
                    {o.detail ? <span className="text-xs text-muted-foreground">{o.detail}</span> : null}
                  </span>
                </button>
              );
            })}
          </div>
          {q.why ? (
            <div className="text-xs text-muted-foreground">
              <Markdown content={t.why + q.why} />
            </div>
          ) : null}
          <div>
            <button
              type="button"
              aria-expanded={expanded[i] ?? false}
              aria-controls={`${formId}-comment-${i}`}
              disabled={busy || voiceActive[i]}
              onClick={() => showComment(i, !expanded[i])}
              className="flex min-h-9 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
            >
              {!expanded[i] && previews[i] ? (
                <svg aria-hidden="true" className="size-4 shrink-0" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="1.5">
                  <path d="M3 17l1-4L14 3a2.12 2.12 0 0 1 3 3L7 16zM12 5l3 3" />
                </svg>
              ) : (
                <span aria-hidden="true" className="shrink-0 text-base">{expanded[i] ? "−" : "+"}</span>
              )}
              <span className="truncate">
                {expanded[i] ? t.collapseField : previews[i] || (choices[i] === null ? t.ownAnswer : t.addComment)}
              </span>
            </button>
            <div id={`${formId}-comment-${i}`} hidden={!expanded[i]}>
              {expanded[i] !== undefined && (
                <VoiceInputTextarea
                  rows={2}
                  disabled={busy}
                  aria-label={commentLabels[i]}
                  value={comments[i]!}
                  onValueChange={(value) => setComments((c) => c.map((x, k) => k === i ? value : x))}
                  onVoiceInputActiveChange={(active) => setVoiceActive((v) => v[i] === active ? v : v.map((x, k) => k === i ? active : x))}
                  placeholder={commentLabels[i]}
                  className="block w-full min-w-0 resize-y rounded-md border border-border bg-transparent px-2 pt-1.5 text-base sm:text-sm"
                />
              )}
            </div>
          </div>
        </div>
      ))}
    </>
  );
  const actions = (
    <>
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!ready || busy}
          onClick={() => onSubmit({ answers: ask.questions.map((_, i) => ({ choice: choices[i] ?? null, comment: comments[i]!.trim() })) })}
          className="min-h-11 rounded-md bg-foreground px-4 py-2 text-background disabled:opacity-50"
        >
          {t.answer}
        </button>
        {onCancel ? (
          <button type="button" disabled={busy || dictating} onClick={onCancel} className="min-h-11 rounded-md px-4 py-2 text-muted-foreground hover:bg-muted disabled:opacity-50">
            {t.notNow}
          </button>
        ) : null}
      </div>
      {error ? <div role="alert" className="max-h-20 overflow-y-auto text-destructive">{error}</div> : null}
    </>
  );
  if (collapse) {
    return <MobilePanel t={t} count={ask.questions.length} collapse={dictating ? undefined : collapse} actions={actions}>{fields}</MobilePanel>;
  }
  return (
    <div className="flex min-w-0 flex-col gap-4 text-foreground">
      {fields}
      {actions}
    </div>
  );
}

/** The card that replaces the thread composer while the agent waits. */
function DecisionCard({ interaction, submit, cancel }: { interaction: { payload: unknown }; submit(v: unknown): Promise<void>; cancel(): Promise<void> }) {
  const t = useStrings();
  const p = interaction.payload as { id: string; ask: Ask };
  const { card, collapse } = useMobileCard();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <div ref={card} className="flex min-w-0 flex-col gap-2 text-sm [overflow-wrap:anywhere]">
      {!collapse && <span className="text-xs text-muted-foreground">{t.cardHeader(p.id)}</span>}
      <DecisionForm
        key={p.id}
        ask={p.ask}
        busy={busy}
        collapse={collapse}
        error={error}
        onSubmit={(a) => {
          setBusy(true);
          setError(null);
          void ownerCall("answer", { id: p.id, answer: a, card: true })
            .then(
              // closes the card; the server may have closed it already
              () => submit(a as unknown as Parameters<typeof submit>[0]).catch(() => {}),
              (e) => setError(e instanceof Error ? e.message : String(e)),
            )
            .finally(() => setBusy(false));
        }}
        onCancel={() => {
          setBusy(true);
          setError(null);
          void cancel().catch((e) => {
            // bb displays cancellation errors below the inline card, behind the mobile panel.
            if (collapse) setError(e instanceof Error ? e.message : String(e));
          }).finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

function useDecisions() {
  const rpc = useRpc<typeof rpcContract>();
  const [data, setData] = useState<{ open: Decision[]; recent: Decision[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(
    () =>
      rpc.call("list", null).then(
        (d) => (setData(d), setError(null)),
        (e) => setError(e instanceof Error ? e.message : String(e)),
      ),
    [rpc],
  );
  useEffect(() => {
    load();
    const id = setInterval(load, POLL_MS);
    return () => clearInterval(id);
  }, [load]);
  return { data, error, load, rpc, setError };
}

function OpenDecision({ d, onAnswer, onDismiss }: { d: Decision; onAnswer(a: Answer): Promise<void>; onDismiss(): Promise<void> }) {
  const t = useStrings();
  const nav = useBbNavigate();
  const [busy, setBusy] = useState(false);
  return (
    <div className="flex flex-col gap-3 rounded-md border border-border p-3 sm:p-4">
      <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
        <button type="button" className="min-w-0 text-left text-primary hover:underline" onClick={() => nav.toThread(d.threadId)}>
          {d.projectName ? `${d.projectName} / ` : ""}
          {d.threadTitle}
        </button>
        <span className="shrink-0">{time(t, d.createdAt)}</span>
      </div>
      <DecisionForm
        ask={d.ask}
        busy={busy}
        onSubmit={(a) => {
          setBusy(true);
          void onAnswer(a).finally(() => setBusy(false));
        }}
        onCancel={() => {
          setBusy(true);
          void onDismiss().finally(() => setBusy(false));
        }}
      />
    </div>
  );
}

function DecisionsPage() {
  const t = useStrings();
  const { data, error, load, setError } = useDecisions();
  const nav = useBbNavigate();
  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));
  return (
    <div className="mx-auto flex min-h-0 w-full max-w-3xl flex-1 flex-col gap-5 overflow-y-auto p-3 text-sm [overflow-wrap:anywhere] sm:p-6">
      <header className="flex flex-wrap items-baseline justify-between gap-x-2">
        <h1 className="text-lg font-semibold">{t.pageTitle}</h1>
        <span className="text-xs text-muted-foreground">{t.pageSubtitle}</span>
      </header>
      {error ? <div className="rounded border border-destructive/40 p-3 text-destructive">{error}</div> : null}
      {data && data.open.length === 0 ? <p className="text-muted-foreground">{t.nothingWaits}</p> : null}
      {data?.open.map((d) => (
        <OpenDecision
          key={d.id}
          d={d}
          onAnswer={(answer) => ownerCall("answer", { id: d.id, answer }).then(load, fail)}
          onDismiss={() => ownerCall("dismiss", { id: d.id }).then(load, fail)}
        />
      ))}
      {data?.recent.length ? (
        <section className="flex flex-col gap-1">
          <h2 className="font-medium">{t.recent}</h2>
          {data.recent.map((d) => (
            <div key={d.id} className="flex flex-col border-b border-border py-1.5">
              <div className="flex items-baseline justify-between gap-2">
                <button type="button" className="min-w-0 truncate text-left text-primary hover:underline" onClick={() => nav.toThread(d.threadId)}>
                  {d.ask.questions[0]!.question.split("\n")[0]}
                </button>
                <span className="shrink-0 text-xs text-muted-foreground">{d.status === "answered" ? t.answeredAt(time(t, d.answeredAt!)) : d.withdrawn ? t.withdrawnShort : t.closedShort}</span>
              </div>
              {d.withdrawn ? <span className="text-xs text-muted-foreground">{d.withdrawn.reason}</span> : null}
              {d.answer ? (
                <span className="text-xs text-muted-foreground">
                  {d.answer.answers.map((a, i) => (a.choice ? d.ask.questions[i]!.options[a.choice - 1]!.label : a.comment)).join(" · ")}
                </span>
              ) : null}
            </div>
          ))}
        </section>
      ) : null}
    </div>
  );
}

function useDecisionsBadge() {
  const t = useStrings();
  const { data } = useDecisions();
  const n = data?.open.length ?? 0;
  if (!n) return null;
  return { text: String(n), tone: "neutral" as const, label: t.badge(n) };
}

/** Signpost glyph (lucide "signpost"). */
function SignpostIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 13v8" />
      <path d="M12 3v3" />
      <path d="M4 6a1 1 0 0 0-1 1v5a1 1 0 0 0 1 1h13a2 2 0 0 0 1.152-.365l3.424-2.317a1 1 0 0 0 0-1.635l-3.424-2.318A2 2 0 0 0 17 6z" />
    </svg>
  );
}

export default definePluginApp((app) => {
  app.experimental_icons.register({ name: "ask-owner/signpost", component: SignpostIcon });
  app.slots.pendingInteraction({ id: "decision", component: DecisionCard as never });
  app.slots.navPanel({
    id: "decisions",
    title: pickStrings(loadedLanguage).pageTitle,
    icon: "ask-owner/signpost",
    path: "decisions",
    component: DecisionsPage,
    experimental_useBadge: useDecisionsBadge,
  });
});
