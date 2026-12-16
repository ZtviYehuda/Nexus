import { useEffect, useRef } from "react";

/**
 * Runs `task` now and then every `intervalMs`, one at a time. Pauses while the tab is in
 * the background and runs again as soon as the user returns, so idle tabs cost nothing.
 */
export function usePolling(task: () => Promise<unknown>, intervalMs: number, key: unknown, enabled = true) {
  const latest = useRef(task);
  useEffect(() => {
    latest.current = task;
  });

  useEffect(() => {
    if (!enabled) return;
    let stopped = false;
    let running = false;
    let timer: number | undefined;

    const run = async () => {
      window.clearTimeout(timer);
      if (stopped || running || document.hidden) return;
      running = true;
      try {
        await latest.current();
      } finally {
        running = false;
        if (!stopped) timer = window.setTimeout(run, intervalMs);
      }
    };

    const onVisible = () => void run();
    void run();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [key, intervalMs, enabled]);
}
