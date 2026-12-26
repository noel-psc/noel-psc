import { useState, type ReactNode } from "react";
import { Check, Copy, Eye, EyeOff, KeyRound, LockKeyhole, Users } from "lucide-react";
import { ApiError } from "../../lib/api";
import { GanttModal } from "./GanttModal";

export function errorText(error: unknown) {
  return error instanceof Error && !(error instanceof TypeError)
    ? error.message
    : "连接失败，请检查网络后重试";
}

const actions = {
  publish: { title: "创建线上看板", submit: "创建并分享", hint: "上传当前排期并保留本机草稿。成员凭口令查看，只有管理链接可以编辑。" },
  rotate: { title: "更换口令", submit: "确认更换", hint: "所有成员将退出看板，需要用新口令重新进入。管理链接仍然有效。" },
  unlock: { title: "输入查看口令", submit: "查看看板", hint: "请向发起人索取口令。解锁后本机可查看 24 小时。" },
};

type PasswordProps = {
  onSubmit: (passphrase: string) => Promise<void>;
} & ({ mode: "unlock" } | { mode: "publish" | "rotate"; onClose: () => void });

export function PassphraseForm(props: PasswordProps) {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { mode, onSubmit } = props;
  const { title, submit, hint } = actions[mode];
  const form = (
    <form className="gantt-form" onSubmit={async (event) => {
      event.preventDefault();
      if (busy) return;
      const passphrase = String(new FormData(event.currentTarget).get("passphrase"));
      const length = Array.from(passphrase).length;
      if (passphrase !== passphrase.trim() || length < 8 || length > 64) {
        setError("口令需为 8–64 个字符，首尾不能有空格");
        return;
      }
      setBusy(true);
      setError("");
      try {
        await onSubmit(passphrase);
      } catch (err) {
        setError(err instanceof ApiError && err.status === 403 && mode === "unlock"
          ? "口令有误，请检查后重试" : errorText(err));
      } finally {
        setBusy(false);
      }
    }}>
      <p>{hint}</p>
      <div className="gantt-password">
        <input
          type={visible ? "text" : "password"}
          className="gantt-field"
          placeholder={mode === "unlock" ? "查看口令" : "设置 8–64 位查看口令"}
          aria-label="查看口令"
          name="passphrase"
          autoComplete={mode === "unlock" ? "current-password" : "new-password"}
          autoCapitalize="none" spellCheck={false} required disabled={busy}
          onChange={() => setError("")}
        />
        <button type="button" aria-label={visible ? "隐藏口令" : "显示口令"} className="gantt-icon" onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={18} /> : <Eye size={18} />}
        </button>
      </div>
      {error && <p role="alert" className="gantt-error">{error}</p>}
      <button className="gantt-btn primary" disabled={busy}>{busy ? "正在提交…" : submit}</button>
    </form>
  );
  return props.mode === "unlock" ? (
    <section className="gantt-lock">
      <LockKeyhole size={30} strokeWidth={1.7} aria-hidden />
      <h1>{title}</h1>
      {form}
    </section>
  ) : <GanttModal title={title} busy={busy} onClose={props.onClose}>{form}</GanttModal>;
}

function CopyLink({ label, url }: { label: string; url: string }) {
  const [state, setState] = useState<"ready" | "copied" | "manual">("ready");
  return (
    <div>
      <button type="button" className="gantt-btn" onClick={async () => {
        try {
          await navigator.clipboard.writeText(url);
          setState("copied");
        } catch {
          setState("manual");
        }
      }}>
        {state === "copied" ? <Check size={16} /> : <Copy size={16} />}
        {state === "copied" ? "已复制" : "复制"}{label}
      </button>
      {state === "manual" && <label className="mt-2 block text-sm">请手动复制{label}
        <input className="gantt-field" readOnly value={url} onFocus={(e) => e.target.select()} />
      </label>}
    </div>
  );
}

export function ShareDialog({ code, token, onClose, onRotate }: {
  code: string;
  token: string;
  onClose: () => void;
  onRotate?: () => void;
}) {
  const url = `${window.location.origin}/tools/gantt/${encodeURIComponent(code)}`;
  return (
    <GanttModal title="分享与管理" onClose={onClose}>
      <section className="gantt-link">
        <h3><Users size={18} />发给成员</h3>
        <p>只读链接不含口令。请另行告知成员查看口令。</p>
        <div className="flex flex-wrap gap-2">
          <CopyLink label="成员链接" url={url} />
          {onRotate && <button className="gantt-btn" onClick={onRotate}>更换口令</button>}
        </div>
      </section>
      <section className="gantt-link">
        <h3><KeyRound size={18} />仅自己保存</h3>
        <p>请单独备份管理链接。持有者拥有管理权限，丢失后无法找回。</p>
        <CopyLink label="管理链接" url={`${url}#manage=${encodeURIComponent(token)}`} />
      </section>
    </GanttModal>
  );
}

export function ConfirmAction({ title, children, onConfirm, onClose }: {
  title: string;
  children: ReactNode;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  return (
    <GanttModal title={title} onClose={onClose} busy={busy}>
      <div className="gantt-form">
        <p>{children}</p>
        {error && <p className="gantt-error" role="alert">{error}</p>}
        <div className="flex flex-wrap justify-end gap-2">
          <button className="gantt-btn" disabled={busy} onClick={onClose}>取消</button>
          <button className="gantt-btn danger" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              await onConfirm();
            } catch (err) {
              setError(errorText(err));
            } finally {
              setBusy(false);
            }
          }}>{busy ? "正在处理…" : `确认${title}`}</button>
        </div>
      </div>
    </GanttModal>
  );
}
