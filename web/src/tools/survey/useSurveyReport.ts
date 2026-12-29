import { useEffect, useState } from "react";
import { ApiError } from "../../lib/api";

export function useSurveyReport<T>(load: () => Promise<T>, onUnauthorized: () => void,
  missing = "这批问卷已过期或被删除，请重新打开问卷。") {
  const [value, setValue] = useState<T>();
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    load().then((data) => {
      if (active) setValue(data);
    }, (cause) => {
      if (!active) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) onUnauthorized();
      else if (cause instanceof ApiError && cause.status === 404) setError(missing);
      else setError("读取失败，请检查网络后重试。");
    });
    return () => { active = false; };
  }, [attempt, load, onUnauthorized, missing]);

  function reload() {
    setValue(undefined);
    setError("");
    setAttempt((previous) => previous + 1);
  }
  return { value, error, reload };
}
