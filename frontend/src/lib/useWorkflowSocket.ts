import { useEffect, useState } from "react";
import { api, type ExecutionEvent } from "../lib/api";

export function useWorkflowSocket(workflowId: string | null, apiKey: string) {
  const [status, setStatus] = useState<"idle" | "connecting" | "live" | "closed" | "error">("idle");
  const [liveEvents, setLiveEvents] = useState<ExecutionEvent[]>([]);

  useEffect(() => {
    if (!workflowId || !apiKey) {
      setStatus("idle");
      return;
    }

    let cancelled = false;
    let ws: WebSocket | null = null;
    let retryTimer: number | null = null;
    let attempt = 0;

    const connect = async () => {
      if (cancelled) return;
      setStatus("connecting");
      try {
        const { ticket } = await api.issueWsTicket(workflowId, apiKey);
        if (cancelled) return;
        const proto = window.location.protocol === "https:" ? "wss" : "ws";
        ws = new WebSocket(
          `${proto}://${window.location.host}/api/v1/workflows/${workflowId}/ws?ticket=${encodeURIComponent(ticket)}`
        );
        ws.onopen = () => {
          attempt = 0;
          setStatus("live");
        };
        ws.onmessage = (msg) => {
          try {
            const ev = JSON.parse(msg.data) as ExecutionEvent;
            setLiveEvents((prev) => [...prev.slice(-99), ev]);
          } catch {
            // ignore malformed frames
          }
        };
        ws.onclose = () => {
          if (cancelled) return;
          setStatus("closed");
          if (attempt < 5) {
            const delay = Math.min(1000 * 2 ** attempt, 12000);
            attempt += 1;
            retryTimer = window.setTimeout(() => void connect(), delay);
          }
        };
        ws.onerror = () => {
          if (!cancelled) setStatus("error");
        };
      } catch {
        if (!cancelled) setStatus("error");
      }
    };

    setLiveEvents([]);
    void connect();

    return () => {
      cancelled = true;
      if (retryTimer !== null) window.clearTimeout(retryTimer);
      if (ws) ws.close();
    };
  }, [workflowId, apiKey]);

  return { status, liveEvents };
}
