"use client";

import {useLayoutEffect, useState} from "react";

export function fitOwnerEditorPane(percentage, viewport) {
  if (viewport < 1024) return Math.min(80, Math.max(20, percentage));
  const minimum = Math.max(20, 364 / viewport * 100);
  const maximum = Math.min(80, 100 - 484 / viewport * 100);
  return Math.min(maximum, Math.max(minimum, percentage));
}

export function useOwnerEditorPane(initial) {
  const [percentage, setPercentage] = useState(initial);
  useLayoutEffect(() => {
    const fit = () => setPercentage(current => fitOwnerEditorPane(current, window.innerWidth));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);
  return [percentage, setPercentage];
}

export function useOwnerEditorViewport() {
  const [top, setTop] = useState(0);
  useLayoutEffect(() => {
    const header = document.querySelector("[data-workspace-header]");
    const measure = () => setTop(Math.max(0, header?.getBoundingClientRect().bottom || 0));
    measure();
    const observer = new ResizeObserver(measure);
    if (header) observer.observe(header);
    window.addEventListener("resize", measure);
    return () => {observer.disconnect(); window.removeEventListener("resize", measure);};
  }, []);
  return {top: `${top}px`, bottom: "var(--mobile-nav-height, 0px)", height: "auto"};
}
