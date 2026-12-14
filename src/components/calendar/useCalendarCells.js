"use client";

import { useRef, useState } from "react";

export default function useCalendarCells(rows, initialIndex) {
  const gridRef = useRef(null);
  const [activeIndex, setActiveIndex] = useState(initialIndex);

  function cellProps(index) {
    return {
      "data-calendar-cell": index,
      tabIndex: index === activeIndex ? 0 : -1,
      onFocus: () => setActiveIndex(index),
      onKeyDown(event) {
        const column = index % 7;
        let next;
        switch (event.key) {
          case "ArrowLeft":
            next = column > 0 ? index - 1 : index;
            break;
          case "ArrowRight":
            next = column < 6 ? index + 1 : index;
            break;
          case "ArrowUp":
            next = index >= 7 ? index - 7 : index;
            break;
          case "ArrowDown":
            next = index + 7 < rows * 7 ? index + 7 : index;
            break;
          case "Home":
            next = index - column;
            break;
          case "End":
            next = index - column + 6;
            break;
          default:
            return;
        }
        event.preventDefault();
        gridRef.current?.querySelector(`[data-calendar-cell="${next}"]`)?.focus();
      },
    };
  }

  return { gridRef, cellProps };
}
