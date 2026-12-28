import { useEffect, useRef } from "react";
import { useBlocker, useLocation, useNavigate, useOutletContext } from "react-router";

export function useDraftNavigation(unsaved: boolean) {
  const { setDirty, lockPending } = useOutletContext<{ setDirty: (dirty: boolean) => void; lockPending: boolean }>();
  const { state, key } = useLocation();
  const navigate = useNavigate();
  const destination = useRef<string | null>(null);
  const blocker = useBlocker(({ historyAction, nextLocation }) =>
    unsaved && !(historyAction === "REPLACE" && nextLocation.pathname === destination.current));

  useEffect(() => {
    if (!unsaved) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    setDirty(true);
    window.addEventListener("beforeunload", warn);
    return () => {
      setDirty(false);
      window.removeEventListener("beforeunload", warn);
    };
  }, [setDirty, unsaved]);

  useEffect(() => {
    if (!unsaved && blocker.state === "blocked") blocker.proceed();
  }, [blocker, unsaved]);

  function replace(path: string, keepEditor = false) {
    destination.current = path;
    // Giving the first save a permalink must not reset the caret or undo history.
    void navigate(path, { replace: true, state: keepEditor ? { draftKey: state?.draftKey ?? key } : null });
  }
  return { blocker, lockPending, replace };
}
