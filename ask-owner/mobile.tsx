import { useLayoutEffect, useRef, useState, type ReactNode, type UIEvent } from "react";
import { createPortal } from "react-dom";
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
    // Choose the layout on each expansion. Switching trees on rotation unmounts
    // bb's voice editor and discards its recording, including any pending retry.
    const phone = Math.min(screen.width, screen.height) <= 540;
    const mobile = window.matchMedia(phone ? "(pointer: coarse)" : "(pointer: coarse) and (max-width: 767px)").matches;
    const button = root.closest("section")?.querySelector<HTMLButtonElement>("button[aria-expanded][aria-controls]");
    const target = button?.getAttribute("aria-controls");
    setToggle(mobile && button && target && document.getElementById(target)?.contains(root) ? button : null);
  }, [density]);
  return { card, collapse: toggle ? () => toggle.click() : undefined };
}

export function MobilePanel({ t, count, collapse, children, actions }: {
  t: Strings;
  count: number;
  collapse?: () => void;
  children: ReactNode;
  actions: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const header = useRef<HTMLElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrollTop = useRef(0);
  const startY = useRef<number | null>(null);
  const [current, setCurrent] = useState(1);

  // bb hides the form with React Activity on collapse and restores its layout effects on expand.
  useLayoutEffect(() => {
    const sheet = dialog.current!;
    const handle = header.current!;
    const content = body.current!;
    // Keep a fast swipe from consuming the next tap on bb's collapsed card.
    const startSwipe = (event: TouchEvent) => {
      startY.current = null;
      if (event.touches.length !== 1 || (event.target as Element).closest("button")) return;
      event.preventDefault();
      startY.current = event.touches[0].clientY;
    };
    handle.addEventListener("touchstart", startSwipe, { passive: false });
    const viewport = window.visualViewport;
    const fit = () => {
      if (!viewport || viewport.scale !== 1) return;
      const bottom = document.documentElement.clientHeight - viewport.height - viewport.offsetTop;
      sheet.style.bottom = `${Math.max(0, bottom)}px`;
      sheet.style.maxHeight = `min(${viewport.height * 0.94}px, calc(${viewport.height}px - env(safe-area-inset-top)))`;
      const focused = document.activeElement;
      if (focused instanceof HTMLTextAreaElement && content.contains(focused)) focused.scrollIntoView({ block: "nearest" });
    };
    // Keep bb's own file previews and image viewer above the sheet.
    sheet.show();
    fit();
    content.scrollTop = scrollTop.current;
    viewport?.addEventListener("resize", fit);
    viewport?.addEventListener("scroll", fit);
    return () => {
      handle.removeEventListener("touchstart", startSwipe);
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

  const panel = (
    <dialog
      ref={dialog}
      aria-label={t.cardTitle}
      onClickCapture={(event) => {
        // On wide screens bb opens files beside the thread under this sheet.
        if ((event.target as Element).closest('a[href^="file:"]')) collapse?.();
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape" && !event.nativeEvent.isComposing && !event.defaultPrevented) {
          event.stopPropagation();
          event.preventDefault();
          collapse?.();
        }
      }}
      className="fixed inset-x-0 top-auto bottom-0 m-0 flex max-h-[94dvh] w-full max-w-none flex-col overflow-hidden rounded-t-2xl border border-border bg-background p-0 text-sm text-foreground shadow-xl"
    >
      <header
        ref={header}
        className="shrink-0 touch-none select-none border-b border-border pl-4 pr-2 pt-2"
        onTouchEnd={(event) => {
          if (startY.current !== null && event.changedTouches[0].clientY - startY.current >= 48) collapse?.();
          startY.current = null;
        }}
      >
        <div className="mx-auto h-1 w-10 rounded-full bg-muted-foreground/50" />
        <div className="flex items-center justify-between gap-2">
          <span className="font-semibold">{count > 1 ? t.questionPosition(current, count) : t.cardTitle}</span>
          <button type="button" aria-label={t.collapse} disabled={!collapse} className="flex size-11 shrink-0 items-center justify-center rounded-full outline-none focus-visible:bg-muted disabled:opacity-50" onClick={collapse}>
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

  // Render outside the host's size container, which can clip fixed children.
  // Stay above bb's floating sidebar toggle (46) and below its drawers (50).
  return createPortal(
    <div
      data-bb-plugin-root=""
      data-bb-plugin="ask-owner"
      data-bb-portaled-overlay=""
      className="fixed inset-0 z-[47] bg-black/40 [overflow-wrap:anywhere]"
      onClick={(event) => { if (event.target === event.currentTarget) collapse?.(); }}
    >
      {panel}
    </div>,
    document.body,
  );
}
