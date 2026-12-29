import { useLayoutEffect, useRef, useState } from "react";
import { Image, Upload } from "lucide-react";
import { Modal } from "../../components/Modal";
import { ApiError } from "../../lib/api";
import { surveyApi, type SurveyImage, type SurveyMark, type SurveyQuestion } from "./api";
import { applyContent, contentFields, imageIssue, styleSelection, type ContentField, type ContentKind } from "./contentEditing";
import { FormattedText, SurveyFigure } from "./SurveyContent";
import { maxImages } from "./surveyModel";
import "./survey-content-editor.css";

export function AttachedImage({ image, open }: { image: SurveyImage; open: () => void }) {
  return <button type="button" className="sq-attached" aria-haspopup="dialog" onClick={open}>
    <Image size={16} aria-hidden/>附图<span>{image.alt}</span>
  </button>;
}

interface ContentProps {
  question: SurveyQuestion;
  block: string;
  kind: ContentKind;
  at: number;
  otherImages: number;
  visible: boolean;
  onUnauthorized: () => void;
  close: () => void;
  apply: (next: SurveyQuestion, report: (message: string) => void) => boolean;
}

export function SurveyContentEditor({ question, block, kind, at, otherImages, visible, onUnauthorized, close, apply }: ContentProps) {
  const [original] = useState(() => contentFields(question));
  const [fields, setFields] = useState(original);
  const [index, setIndex] = useState(() => original.findIndex(item => item.kind === kind && item.at === at));
  const [issue, report] = useState("");
  const [uploading, setUploading] = useState(false);
  const source = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const description = useRef<HTMLDivElement>(null);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const field = fields[index];
  const { text, marks, image } = field;
  const heading = question.type === "material" && field.kind === "title";
  useLayoutEffect(() => {
    const area = source.current;
    const output = preview.current;
    if (!area || !output || area.scrollHeight <= area.clientHeight) return;
    output.scrollTop = area.scrollTop / (area.scrollHeight - area.clientHeight) * (output.scrollHeight - output.clientHeight);
  }, [marks, index]);
  let images = otherImages;
  let invalid = "";
  for (const item of fields) {
    if (!item.image) continue;
    images++;
    const problem = imageIssue(item.image);
    if (problem && !invalid) invalid = `${item.label}　${problem}`;
  }
  const full = !image && images >= maxImages;
  // Wrapping the live caption or expanding an error can push the focused
  // input under the dialog footer without moving the caret to another field.
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (active && description.current?.contains(active)) active.scrollIntoView({ block: "nearest" });
  }, [image, invalid, issue]);

  function update(patch: Pick<ContentField, "marks" | "image">) {
    report("");
    setFields(fields.with(index, { ...field, ...patch }));
  }
  function style(value?: SurveyMark["style"]) {
    const area = source.current!;
    if (area.selectionStart === area.selectionEnd) {
      area.focus();
      return report("请先在原文中选中要设置的文字。");
    }
    const next = styleSelection(text, marks, area.selectionStart, area.selectionEnd, value);
    if (typeof next === "string") return report(next);
    update({ marks: next });
  }
  async function upload(file: File) {
    if (uploading || full) return;
    if (file.size > 8 * 1024 * 1024) return report("图片不能超过 8 MiB，请压缩后重试。");
    if (file.type && !["image/png", "image/jpeg", "image/webp"].includes(file.type)) return report("请选择 PNG、JPEG 或 WebP 图片。");
    report("");
    setUploading(true);
    try {
      const { id } = await surveyApi.uploadImage(file);
      if (active.current) update({ image: { id, alt: "" } });
    } catch (cause) {
      if (!active.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        close();
        onUnauthorized();
      } else report(cause instanceof ApiError ? cause.message : "上传失败，请检查网络后重新选择图片。");
    } finally {
      if (active.current) setUploading(false);
    }
  }
  function submit() {
    const changes = fields.filter((item, i) => item.marks !== original[i].marks || item.image !== original[i].image);
    if (!changes.length || apply(applyContent(question, changes), report)) close();
  }

  // A system file picker can background the tab. Keep the input and unapplied
  // changes alive while the workspace conceals the native dialog.
  return <>
    <input hidden type="file" ref={picker} aria-label="选择图片文件" accept="image/png,image/jpeg,image/webp"
      onChange={event => {
        const file = event.currentTarget.files?.[0];
        event.currentTarget.value = "";
        if (file) void upload(file);
      }}/>
    {visible && <Modal title="图文设置" wide onClose={close}>
      <div className="sq-content-editor">
        <fieldset disabled={uploading}>
          <label className="sq-content-target"><bdi>{block}</bdi>
            <select className="site-input" aria-label="选择字段" value={index} onChange={event => {
              report("");
              setIndex(Number(event.currentTarget.value));
            }}>
              {fields.map((item, i) => <option value={i} key={i}>{item.label}</option>)}
            </select>
          </label>
          {text ? <>
            <label className="sq-content-source">选中原文中的文字
              <textarea className="site-input" aria-label="原文" key={index} ref={source} readOnly value={text}
                rows={field.kind === "body" || field.kind === "alternative" ? 4 : 2}
                onKeyDown={event => {
                  // Chromium moves the document selection outside a read-only textarea on Ctrl+Home/End.
                  if (!(event.ctrlKey || event.metaKey) || (event.key !== "Home" && event.key !== "End")) return;
                  event.preventDefault();
                  const area = event.currentTarget;
                  const edge = event.key === "Home" ? 0 : area.value.length;
                  const anchor = !event.shiftKey ? edge : area.selectionDirection === "backward" ? area.selectionEnd : area.selectionStart;
                  area.setSelectionRange(Math.min(edge, anchor), Math.max(edge, anchor), edge < anchor ? "backward" : "forward");
                  area.scrollTop = edge ? area.scrollHeight : 0;
                }}/>
            </label>
            <div className="sq-content-styles" role="group" aria-label="文字样式" onMouseDown={event => event.preventDefault()}>
              <button type="button" className="sq-action" onClick={() => style("bold")}><strong>加粗</strong></button>
              <button type="button" className="sq-action" onClick={() => style("italic")}><em>斜体</em></button>
              <button type="button" className="sq-action" onClick={() => style("underline")}><u>下划线</u></button>
              <button type="button" className="sq-action" onClick={() => style()}>清除样式</button>
            </div>
            <div className="sq-content-preview" key={`preview-${index}`} ref={preview} role="region" aria-label="文字预览" tabIndex={0}>
              <bdi><FormattedText text={text} marks={marks}/></bdi>
            </div>
          </> : <p className="sq-content-note">回到问卷填写{field.label}后，即可设置文字样式。</p>}
          {heading ? <p className="sq-content-note">要给材料附图，请选择正文。</p> : <>
            {image && <SurveyFigure image={image}/>}
            <div className="sq-content-picture">
              <button type="button" className="site-btn-secondary" disabled={full} onClick={() => picker.current?.click()}>
                <Upload size={16} aria-hidden/>{image ? "替换图片" : "上传图片"}
              </button>
              {image && <button type="button" className="sq-action" onClick={() => update({ image: undefined })}>移除图片</button>}
              {full ? <span className="sq-content-note">本版已插入 {maxImages} 处图片，请先移除一处。</span> :
                !image && <span className="sq-content-note">PNG、JPEG 或 WebP，最多 8 MiB</span>}
            </div>
            {image && <div className="sq-content-description" ref={description} onPaste={event => {
              if (!/[\r\n\u0085\u2028\u2029]/.test(event.clipboardData.getData("text/plain"))) return;
              event.preventDefault();
              report("替代文字和图注不能换行。");
            }}>
              <label>替代文字 <span>必填，最多 160 字</span>
                <input className="site-input" aria-label="替代文字" required autoComplete="off" value={image.alt}
                  placeholder="简述图片中与题目有关的内容" onChange={event => update({ image: { ...image, alt: event.currentTarget.value } })}/>
              </label>
              <label>图注 <span>选填，最多 240 字</span>
                <input className="site-input" aria-label="图注" autoComplete="off" value={image.caption ?? ""}
                  onChange={event => update({ image: { ...image, caption: event.currentTarget.value } })}/>
              </label>
            </div>}
          </>}
        </fieldset>
        {uploading ? <p role="status"><progress aria-label="图片上传进度"/>正在上传图片…</p> :
          (issue || invalid) && <p className="workspace-error" role="alert">{issue || invalid}</p>}
        <footer>
          <button type="button" className="site-control px-3" onClick={close}>取消</button>
          <button type="button" className="workspace-primary" onClick={submit} disabled={uploading || !!invalid}>应用</button>
        </footer>
      </div>
    </Modal>}
  </>;
}
