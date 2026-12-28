import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AlertCircle, CheckCircle2, X } from "lucide-react";
import "./Toast.css";

interface ToastItem {
  id: number;
  kind: "success" | "error";
  text: string;
}

interface ToastContextValue {
  notify: (text: string, kind?: "success" | "error") => void;
}

const ToastContext = createContext<ToastContextValue>({
  notify: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [item, setItem] = useState<ToastItem | null>(null);
  const timer = useRef<number | null>(null);

  const dismiss = useCallback(() => {
    if (timer.current) {
      window.clearTimeout(timer.current);
      timer.current = null;
    }
    setItem(null);
  }, []);

  const notify = useCallback((text: string, kind: "success" | "error" = "success") => {
    if (timer.current) window.clearTimeout(timer.current);
    setItem({ id: Date.now(), kind, text });
    timer.current = window.setTimeout(() => {
      setItem(null);
      timer.current = null;
    }, kind === "error" ? 4500 : 2800);
  }, []);

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  return (
    <ToastContext.Provider value={{ notify }}>
      {children}
      {item && (
        <div
          key={item.id}
          role={item.kind === "error" ? "alert" : "status"}
          aria-live={item.kind === "error" ? "assertive" : "polite"}
          data-kind={item.kind}
          className="global-toast"
        >
          {item.kind === "error" ? (
            <AlertCircle size={16} className="global-toast-icon" aria-hidden />
          ) : (
            <CheckCircle2 size={16} className="global-toast-icon" aria-hidden />
          )}
          <span>{item.text}</span>
          <button
            type="button"
            className="global-toast-close"
            aria-label="关闭提示"
            onClick={dismiss}
          >
            <X size={15} aria-hidden />
          </button>
        </div>
      )}
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}
