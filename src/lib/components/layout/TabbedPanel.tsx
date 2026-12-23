"use client";

import { useEffect, useRef, useState, ReactNode } from "react";

export type TabDef<TId extends string = string> = {
  id: TId;
  label: string;
  /** If true, renders a × button to close the tab. Use with onTopTabClose. */
  closeable?: boolean;
};

type TabbedPanelProps<TTop extends string, TLeft extends string> = {
  topTabs: readonly TabDef<TTop>[];
  leftTabs: readonly TabDef<TLeft>[];
  renderContent: (left: TLeft, top: TTop) => ReactNode;
  /** Override left tab label rendering — receives the full TabDef so callers can act on metadata */
  renderLeftTab?: (tab: TabDef<TLeft>) => ReactNode;
  /** Optional badge count shown next to each top tab label */
  getCount?: (left: TLeft, top: TTop) => number;
  defaultTop?: TTop;
  defaultLeft?: TLeft;
  /** Controlled active top tab. If provided, component defers to parent for top tab selection. */
  activeTop?: TTop;
  /** Called when a top tab is clicked (controlled + uncontrolled modes). */
  onActiveTopChange?: (id: TTop) => void;
  /** Called when a closeable tab's × button is clicked. Parent should remove the tab from topTabs. */
  onTopTabClose?: (id: TTop) => void;
  /**
   * Hide the left tab rail below the sm breakpoint. For panels whose single left tab only labels the
   * context (e.g. the acting identity, which the page header already names), where the rail would
   * otherwise eat ~¼ of a phone's width.
   */
  collapseLeftOnMobile?: boolean;
  /** The panel hugs its content instead of the min-h-96 default. For short lists above other content. */
  fitContent?: boolean;
};

// The tab strip overlaps the panel's top border by 1px; the active tab has no bottom border, so its
// fill covers that line and the tab reads as part of the panel. The extra 1px keeps it level with the rest.
const ACTIVE_TOP =
  "border-b-0 border-soft-grey bg-grey-white text-rich-brown pb-[calc(0.625rem+1px)]";
const INACTIVE_TOP =
  "border-soft-grey bg-ash-green/60 text-misty-forest hover:bg-ash-green hover:text-warm-grey";

const ACTIVE_LEFT =
  "border-r-0 border-soft-grey bg-grey-white text-rich-brown z-10 relative translate-x-1 -mr-1";
const INACTIVE_LEFT =
  "border-soft-grey bg-ash-green/60 text-misty-forest hover:bg-ash-green hover:text-warm-grey";

export function TabbedPanel<TTop extends string, TLeft extends string>({
  topTabs,
  leftTabs,
  renderContent,
  renderLeftTab,
  getCount,
  defaultTop,
  defaultLeft,
  activeTop: controlledActiveTop,
  onActiveTopChange,
  onTopTabClose,
  collapseLeftOnMobile = false,
  fitContent = false,
}: TabbedPanelProps<TTop, TLeft>) {
  const [internalActiveTop, setInternalActiveTop] = useState<TTop>(
    defaultTop ?? topTabs[0].id
  );
  const [activeLeft, setActiveLeft] = useState<TLeft>(
    defaultLeft ?? leftTabs[0].id
  );

  // Controlled mode: use parent-provided activeTop; otherwise use internal state.
  const activeTop = controlledActiveTop !== undefined ? controlledActiveTop : internalActiveTop;

  const handleTopClick = (id: TTop) => {
    setInternalActiveTop(id);
    onActiveTopChange?.(id);
  };

  // On a phone the tabs scroll sideways instead of squeezing. Keep the active one in view — by
  // scrolling the strip only, so a panel below the fold never pulls the page down to it.
  const stripRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const strip = stripRef.current;
    const tab = strip?.querySelector<HTMLElement>(`[data-tab-id="${CSS.escape(activeTop)}"]`);
    if (!strip || !tab) return;
    const left = tab.offsetLeft; // the strip is `relative`, so this is already within it
    const right = left + tab.offsetWidth;
    if (left < strip.scrollLeft) strip.scrollTo({ left, behavior: "smooth" });
    else if (right > strip.scrollLeft + strip.clientWidth) strip.scrollTo({ left: right - strip.clientWidth, behavior: "smooth" });
  }, [activeTop, topTabs.length]);

  return (
    <div className="w-full">
      {/* Top row: spacer aligns with left column + top tabs */}
      <div className="flex items-end">
        <div className={`w-14 shrink-0 ${collapseLeftOnMobile ? "hidden sm:block" : ""}`} />
        {/* -mb-px + z-10: the strip sits over the panel's top border (see ACTIVE_TOP).
            isolation: isolate keeps that stacking reliable in Safari. */}
        <div
          ref={stripRef}
          className="relative z-10 -mb-px flex flex-1 min-w-0 items-end gap-1 px-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:flex-none sm:gap-1.5 sm:overflow-visible"
          style={{ isolation: "isolate" }}
        >
          {topTabs.map((tab) => {
            const isActive = tab.id === activeTop;
            const count = getCount?.(activeLeft, tab.id);
            return (
              <button
                key={tab.id}
                data-tab-id={tab.id}
                onClick={() => handleTopClick(tab.id)}
                // Tabs keep their size; when they don't fit, the strip scrolls instead of squeezing them.
                className={`relative shrink-0 whitespace-nowrap px-3 py-2 text-xs sm:px-5 sm:py-2.5 sm:text-sm font-medium rounded-t-lg border cursor-pointer select-none ${
                  isActive ? ACTIVE_TOP : INACTIVE_TOP
                }`}
              >
                <span className="inline-block max-w-[10rem] sm:max-w-[12rem] truncate align-bottom">{tab.label}</span>
                {count !== undefined && (
                  <span className="ml-1.5 text-xs opacity-60">({count})</span>
                )}
                {tab.closeable && (
                  <span
                    onClick={(e) => { e.stopPropagation(); onTopTabClose?.(tab.id); }}
                    className="ml-1.5 opacity-50 hover:opacity-100 transition-opacity"
                    role="button"
                    aria-label={`Close ${tab.label}`}
                  >
                    ×
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* Main row: left tabs + panel */}
      <div className="flex items-start">
        {/* Left tab column — narrow; content rotated -90deg to save horizontal space */}
        <div className={`flex-col gap-1.5 pb-1 w-14 shrink-0 ${collapseLeftOnMobile ? "hidden sm:flex" : "flex"}`}>
          {leftTabs.map((tab) => {
            const isActive = tab.id === activeLeft;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveLeft(tab.id)}
                className={`relative h-40 overflow-hidden rounded-l-lg border w-full transition-colors cursor-pointer select-none ${
                  isActive ? ACTIVE_LEFT : INACTIVE_LEFT
                }`}
              >
                {/* Rotate content -90deg: anchored at bottom-left, folds up to fill the button */}
                <div
                  style={{
                    position: "absolute",
                    width: "160px",
                    left: 0,
                    top: "100%",
                    transformOrigin: "top left",
                    transform: "rotate(-90deg)",
                  }}
                >
                  {renderLeftTab ? renderLeftTab(tab) : tab.label}
                </div>
              </button>
            );
          })}
        </div>

        {/* Panel */}
        <div className={`border border-soft-grey rounded-b-xl rounded-tr-xl bg-grey-white shadow-glow flex-1 min-w-0 ${fitContent ? "" : "min-h-96"}`}>
          {renderContent(activeLeft, activeTop)}
        </div>
      </div>
    </div>
  );
}
