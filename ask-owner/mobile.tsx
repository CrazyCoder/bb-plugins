import { useLayoutEffect, useRef, useState, type ReactNode, type UIEvent } from "react";
import { experimental_useQuestionFormHost as useQuestionFormHost } from "@get-bb/plugin-sdk/app";
import type { Strings } from "./strings";

/** bb owns the expanded state. Only use a sheet when we can return to the same card. */
export function useMobileCard() {
  const card = useRef<HTMLDivElement>(null);
  const { density } = useQuestionFormHost();
  const [toggle, setToggle] = useState<HTMLButtonElement | null>(null);
  useLayoutEffect(() => {
    const root = card.current;
    if (!root || density !== "default") return;
    const screen = window.matchMedia("(pointer: coarse) and (max-width: 767px), (pointer: coarse) and (max-height: 540px)");
    const update = () => {
      const button = root.closest("section")?.querySelector<HTMLButtonElement>("button[aria-expanded][aria-controls]");
      const target = button?.getAttribute("aria-controls");
      setToggle(screen.matches && button && target && document.getElementById(target)?.contains(root) ? button : null);
    };
    update();
    screen.addEventListener("change", update);
    return () => screen.removeEventListener("change", update);
  }, [density]);
  return { card, collapse: toggle ? () => toggle.click() : undefined };
}

export function MobilePanel({ t, count, collapse, children, actions }: {
  t: Strings;
  count: number;
  collapse(): void;
  children: ReactNode;
  actions: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const startY = useRef<number | null>(null);
  const [current, setCurrent] = useState(1);

  // bb hides the form with React Activity on collapse and restores its layout effects on expand.
  useLayoutEffect(() => {
    const sheet = dialog.current!;
    const content = body.current!;
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport || viewport.scale !== 1) return;
      const bottom = document.documentElement.clientHeight - viewport.height - viewport.offsetTop;
      sheet.style.bottom = `${Math.max(0, bottom)}px`;
      sheet.style.maxHeight = `min(${viewport.height * 0.94}px, calc(${viewport.height}px - env(safe-area-inset-top)))`;
      const focused = document.activeElement;
      if (focused instanceof HTMLTextAreaElement && content.contains(focused)) focused.scrollIntoView({ block: "nearest" });
    };
    sheet.showModal();
    fit();
    content.scrollTop = scrollTop.current;
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      viewport?.removeEventListener("resize", fit);
      viewport?.removeEventListener("scroll", fit);
      sheet.close();
    };
  }, []);

  function trackQuestion({ currentTarget: content }: UIEvent<HTMLDivElement>) {
    scrollTop.current = content.scrollTop;
    if (count === 1) return;
    const atEnd = content.scrollTop + content.clientHeight >= content.scrollHeight - 1;
    const line = content.getBoundingClientRect().top + content.clientHeight / 3;
    const questions = content.querySelectorAll<HTMLElement>(":scope > [data-question]");
    const index = Array.from(questions).findIndex((el) => el.getBoundingClientRect().bottom > line);
    setCurrent(atEnd || index < 0 ? count : index + 1);
  }

  return (
    <dialog
      ref={dialog}
      aria-label={t.cardTitle}
      onCancel={(event) => { event.preventDefault(); collapse(); }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 flex max-h-[94dvh] w-full max-w-none flex-col overflow-hidden rounded-t-2xl border border-border bg-background p-0 text-sm text-foreground shadow-xl backdrop:bg-black/40"
    >
      <header
        className="shrink-0 touch-none select-none border-b border-border pl-4 pr-2 pt-2"
        onTouchStart={(event) => { startY.current = event.touches.length === 1 ? event.touches[0].clientY : null; }}
        onTouchEnd={(event) => {
          if (startY.current !== null && event.changedTouches[0].clientY - startY.current >= 48) collapse();
          startY.current = null;
        }}
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/50" />
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{count > 1 ? t.questionPosition(current, count) : t.cardTitle}</span>
          <button type="button" aria-label={t.collapse} className="flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:bg-muted" onClick={collapse}>
            <svg width="20" height="20" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="m4 7 6 6 6-6" />
            </svg>
          </button>
        </div>
      </header>
      <div ref={body} onScroll={trackQuestion} className="flex min-h-0 flex-col gap-4 overflow-y-auto overscroll-contain p-4">
        {children}
      </div>
      <footer className="shrink-0 border-t border-border px-4 pt-2 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {actions}
      </footer>
    </dialog>
  );
}
