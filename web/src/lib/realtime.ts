import { useEffect, useRef, useState } from "react";

export type RealtimeStatus = "idle" | "connecting" | "live" | "reconnecting";

interface UseRoomEventsOptions {
  eventName: string;
  onEvent: (payload: Record<string, unknown>) => void;
  onOpen?: () => void;
  onDisconnect?: (closed: boolean) => void;
}

export function useRoomEvents(url: string | null, options: UseRoomEventsOptions) {
  const { eventName } = options;
  const [status, setStatus] = useState<RealtimeStatus>(() => (url ? "connecting" : "idle"));
  const [onlineCount, setOnlineCount] = useState(1);

  const callbacks = useRef(options);
  useEffect(() => {
    callbacks.current = options;
  }, [options]);

  useEffect(() => {
    if (!url || typeof EventSource === "undefined") {
      return;
    }

    let hasOpenedOnce = false;
    const es = new EventSource(url);

    es.onopen = () => {
      const reconnected = hasOpenedOnce;
      hasOpenedOnce = true;
      setStatus("live");
      if (callbacks.current.onOpen) callbacks.current.onOpen();
      else if (reconnected) callbacks.current.onEvent({ reason: "reconnected" });
    };

    es.addEventListener("presence", (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as {
          onlineCount?: number;
        };
        if (typeof parsed.onlineCount === "number" && parsed.onlineCount >= 1) {
          setOnlineCount(parsed.onlineCount);
        }
      } catch {
        // Ignore malformed SSE payload.
      }
    });

    es.addEventListener(eventName, (ev) => {
      try {
        const parsed = JSON.parse((ev as MessageEvent<string>).data) as Record<
          string,
          unknown
        >;
        callbacks.current.onEvent(parsed);
      } catch {
        callbacks.current.onEvent({});
      }
    });

    es.onerror = () => {
      setStatus("reconnecting");
      callbacks.current.onDisconnect?.(es.readyState === EventSource.CLOSED);
    };

    return () => {
      es.close();
    };
  }, [url, eventName]);

  return { status, onlineCount };
}
