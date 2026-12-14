"use client";

import { useEffect, useRef, useState } from "react";
import { motionSafeScrollBehavior } from "@/lib/scrollBehavior";

export function chapterPanelProps(id, activeTab) {
  const selected = activeTab === id;
  return {
    id: `panel-${id}`,
    className: `chapter-panel ${selected ? "active" : ""}`,
    role: "tabpanel",
    "aria-labelledby": `property-tab-${id}`,
    "aria-hidden": !selected,
    inert: !selected,
  };
}

export function usePropertyChapters(externalActiveTab, ready) {
  const scrollRef = useRef(null);
  const [activeTab, setActiveTab] = useState(externalActiveTab || "space");
  const [openedChapters, setOpenedChapters] = useState(() => new Set([activeTab]));

  useEffect(() => {
    if (!ready) return;
    if (externalActiveTab) {
      setActiveTab(externalActiveTab);
      const story = scrollRef.current?.closest(".page")?.querySelector(".zone-story");
      if (story) story.scrollTop = 0;
      return;
    }
    const frame = requestAnimationFrame(() => {
      const chapter = new URLSearchParams(window.location.search).get("chapter");
      if (!chapter) return;
      const rail = scrollRef.current;
      const tabs = rail?.querySelectorAll('[role="tab"]') ?? [];
      if (!Array.from(tabs).some((tab) => tab.dataset.chapter === chapter)) return;
      setActiveTab(chapter);
      if (chapter === "units" && rail.getBoundingClientRect().top < 0) {
        rail.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      }
    });
    return () => cancelAnimationFrame(frame);
  }, [externalActiveTab, ready]);

  useEffect(() => {
    setOpenedChapters((prev) => prev.has(activeTab) ? prev : new Set(prev).add(activeTab));
    const rail = scrollRef.current;
    const selected = rail?.querySelector('[aria-selected="true"]');
    if (!selected) return;
    const reveal = () => {
      const bounds = rail.getBoundingClientRect();
      const tab = selected.getBoundingClientRect();
      const delta = tab.left < bounds.left ? tab.left - bounds.left : Math.max(0, tab.right - bounds.right);
      if (delta) rail.scrollBy({ left: delta, behavior: "instant" });
    };
    reveal();
    const resize = new ResizeObserver(reveal);
    resize.observe(rail);
    resize.observe(selected);
    return () => resize.disconnect();
  }, [activeTab, ready]);

  function handleTabClick(id, keyboard = false) {
    setActiveTab(id);
    const url = new URL(window.location.href);
    url.searchParams.set("chapter", id);
    window.history.replaceState(null, "", url);
    const rail = scrollRef.current;
    const button = rail?.querySelector(`[data-chapter="${id}"]`);
    if (!button) return;
    if (keyboard || !rail.contains(document.activeElement)) button.focus({ preventScroll: true });
    if (window.innerWidth <= 768 || keyboard) {
      button.scrollIntoView({
        behavior: keyboard ? "instant" : motionSafeScrollBehavior(),
        block: window.innerWidth <= 768 ? "start" : "nearest",
        inline: "nearest",
      });
    }
  }

  function onKeyDown(event) {
    const tabs = Array.from(scrollRef.current.querySelectorAll('[role="tab"]'));
    const index = tabs.indexOf(event.currentTarget);
    const targets = {
      ArrowLeft: (index + tabs.length - 1) % tabs.length,
      ArrowRight: (index + 1) % tabs.length,
      Home: 0,
      End: tabs.length - 1,
    };
    if (!Object.hasOwn(targets, event.key)) return;
    event.preventDefault();
    handleTabClick(tabs[targets[event.key]].dataset.chapter, true);
  }

  function tabProps(id) {
    return {
      id: `property-tab-${id}`,
      role: "tab",
      "data-chapter": id,
      "aria-controls": `panel-${id}`,
      "aria-selected": activeTab === id,
      tabIndex: activeTab === id ? 0 : -1,
      onKeyDown,
      onClick: (event) => handleTabClick(id, event.detail === 0),
    };
  }

  return { activeTab, openedChapters, scrollRef, handleTabClick, tabProps };
}
