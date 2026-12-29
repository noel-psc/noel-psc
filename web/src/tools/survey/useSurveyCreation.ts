import { useLayoutEffect, useRef, useState } from "react";
import { useNavigate } from "react-router";
import { useWorkspace } from "../../access/WorkspaceSession";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyDefinition } from "./api";

// One creation dialog owns one identity. If the response was lost, a retry at
// revision zero can recover that draft but cannot overwrite a later edit.
export function useSurveyCreation() {
  const navigate = useNavigate();
  const { refresh } = useWorkspace();
  const [code] = useState(() => crypto.randomUUID());
  const [saving, setSaving] = useState(false);
  const [failure, setFailure] = useState("");
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function create(definition: SurveyDefinition, preview = false) {
    if (saving) return;
    setSaving(true);
    setFailure("");
    try {
      const draft = await surveyApi.save(code, { revision: 0, definition });
      if (mounted.current) void navigate(`/tools/survey/${draft.code}`, { state: preview ? { importPreview: true } : null });
    } catch (cause) {
      if (!mounted.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        void refresh();
        setFailure("请确认工作台已解锁，再重试创建。");
      } else if (cause instanceof ApiError && cause.status === 409) {
        setFailure("上次创建的问卷已有修改，请到「全部问卷」核对。已有问卷不会被覆盖。");
      } else if (cause instanceof ApiError && (cause.status === 400 || cause.status === 413 || cause.status === 429)) {
        setFailure(cause.message);
      } else {
        setFailure("尚未确认创建结果。请在这里重试，不会重复创建问卷。");
      }
      setSaving(false);
    }
  }

  return { create, saving, failure, clearFailure: () => setFailure("") };
}
