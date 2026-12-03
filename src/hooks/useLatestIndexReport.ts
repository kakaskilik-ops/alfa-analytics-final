import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "@/lib/supabase";
import type { AlfaIndexReport } from "@/services/alfaIndex";
import { fetchLatestIndexReport } from "@/services/alfaIndexReports";

/** Both home and ALFA INDEX use the same read path and refresh interval. No database or Realtime configuration changes. */
export function useLatestIndexReport(enabled = true) {
  const [snapshot, setSnapshot] = useState<{
    report: AlfaIndexReport | null;
    status: string;
    error: string;
  }>({ report: null, status: "loading", error: "" });
  const active = useRef(false),
    pending = useRef<AbortController | null>(null),
    lastReport = useRef<AlfaIndexReport | null>(null);
  const reload = useCallback(async () => {
    if (!active.current || !enabled || pending.current) return;
    if (!supabase) {
      setSnapshot({ report: null, status: "unconfigured", error: "" });
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    try {
      const report = await fetchLatestIndexReport(
        controller.signal,
        lastReport.current,
      );
      if (active.current && !controller.signal.aborted) {
        lastReport.current = report;
        setSnapshot({ report, status: "ready", error: "" });
      }
    } catch {
      if (active.current && !controller.signal.aborted) {
        lastReport.current = null;
        setSnapshot({
          report: null,
          status: "error",
          error: "Сохранённый расчёт ALFA INDEX временно недоступен.",
        });
      }
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, [enabled]);
  useEffect(() => {
    active.current = true;
    if (!enabled) {
      setSnapshot({ report: null, status: "restricted", error: "" });
      return () => {
        active.current = false;
      };
    }
    void reload();
    const refreshVisible = () => {
      if (document.visibilityState === "visible") void reload();
    };
    const timer = setInterval(refreshVisible, 30000);
    window.addEventListener("focus", refreshVisible);
    document.addEventListener("visibilitychange", refreshVisible);
    return () => {
      active.current = false;
      pending.current?.abort();
      pending.current = null;
      lastReport.current = null;
      clearInterval(timer);
      window.removeEventListener("focus", refreshVisible);
      document.removeEventListener("visibilitychange", refreshVisible);
    };
  }, [enabled, reload]);
  return { ...snapshot, report: enabled ? snapshot.report : null, reload };
}
