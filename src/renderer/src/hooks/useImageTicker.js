import { createContext, useContext, useEffect, useState } from "react";

export const AUTO_ADVANCE_MS = 5000;

/**
 * One timer for the whole grid.
 *
 * Every card with several images advances on the same beat. Giving each card
 * its own interval would mean a hundred timers waking the app up out of step,
 * for an effect the user perceives as a single rhythm anyway.
 */
export const useSharedTicker = ({ paused }) => {
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (paused) return undefined;

    const reducedMotion = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    if (reducedMotion?.matches) return undefined;

    let timer = null;

    const start = () => {
      if (timer) return;
      timer = setInterval(() => setTick((value) => value + 1), AUTO_ADVANCE_MS);
    };

    const stop = () => {
      if (!timer) return;
      clearInterval(timer);
      timer = null;
    };

    // Nothing should keep ticking while the window is in the background.
    const onVisibility = () => (document.hidden ? stop() : start());

    onVisibility();
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      stop();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [paused]);

  return tick;
};

export const TickerContext = createContext(0);

export const useTicker = () => useContext(TickerContext);
