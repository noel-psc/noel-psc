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

interface ImageEditorProps {
  image?: SurveyImage;
  full?: boolean;
  cover?: boolean;
  invalid?: string;
  change: (image?: SurveyImage) => void;
  onUnauthorized: () => void;
  close: () => void;
}

// Keep the picker and pending file with the editor, outside the modal that
// disappears when a system file picker backgrounds the workspace.
export function useSurveyImageEditor({ image, full, cover, invalid, change, onUnauthorized, close }: ImageEditorProps) {
  const [issue, setIssue] = useState<{ message: string; file?: File }>();
  const [uploading, setUploading] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const description = useRef<HTMLDivElement>(null);
  const active = useRef(true);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  // A wrapping caption or error can push an input under the dialog footer.
  useLayoutEffect(() => {
    const focused = document.activeElement;
    if (focused && description.current?.contains(focused)) focused.scrollIntoView({ block: "nearest" });
  }, [image, invalid, issue]);

  function report(message: string, file?: File) {
    setIssue(message ? { message, file } : undefined);
  }
  async function upload(file: File) {
    if (uploading || full) return;
    if (file.size > 8 * 1024 * 1024) return report("图片不能超过 8 MiB，请压缩后重试。");
    if (file.type && !["image/png", "image/jpeg", "image/webp"].includes(file.type)) return report("请选择 PNG、JPEG 或 WebP 图片。");
    report("");
    setUploading(true);
    try {
      const { id } = await surveyApi.uploadImage(file);
      if (active.current) change({ id, alt: "" });
    } catch (cause) {
      if (!active.current) return;
      if (cause instanceof ApiError && (cause.status === 401 || cause.status === 403)) {
        close();
        onUnauthorized();
      } else report(cause instanceof ApiError ? cause.message : "上传失败，请检查网络后重试。", file);
    } finally {
      if (active.current) setUploading(false);
    }
  }

  const noun = cover ? "封面" : "图片";
  const input = <input hidden type="file" ref={picker} aria-label={`选择${noun}文件`} accept="image/png,image/jpeg,image/webp"
    onChange={event => {
      const file = event.currentTarget.files?.[0];
      event.currentTarget.value = "";
      if (file) void upload(file);
    }}/>;
  const controls = <>
    <div className="sq-content-picture">
      <button type="button" className="site-btn-secondary" disabled={full} onClick={() => picker.current?.click()}>
        <Upload size={16} aria-hidden/>{image ? "替换" : "上传"}{noun}
      </button>
      {image && <button type="button" className="sq-action" onClick={() => change()}>移除{noun}</button>}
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
          placeholder={cover ? "简述封面画面" : "简述图片中与题目有关的内容"} onChange={event => change({ ...image, alt: event.currentTarget.value })}/>
      </label>
      <label>图注 <span>选填，最多 240 字</span>
        <input className="site-input" aria-label="图注" autoComplete="off" value={image.caption ?? ""}
          onChange={event => change({ ...image, caption: event.currentTarget.value })}/>
      </label>
    </div>}
  </>;
  const retry = issue?.file;
  const feedback = uploading ? <p role="status"><progress aria-label="图片上传进度"/>正在上传图片…</p> :
    (issue || invalid) && <p className="workspace-error" role="alert">{issue?.message || invalid}
      {retry && <button type="button" className="site-control px-3" onClick={() => void upload(retry)}>重试上传</button>}
    </p>;
  return { input, controls, feedback, uploading, report };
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
  const source = useRef<HTMLTextAreaElement>(null);
  const preview = useRef<HTMLDivElement>(null);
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
  const { input, controls, feedback, uploading, report } = useSurveyImageEditor({
    image, full: !image && images >= maxImages, invalid, change: image => update({ image }), onUnauthorized, close,
  });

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
  function submit() {
    const changes = fields.filter((item, i) => item.marks !== original[i].marks || item.image !== original[i].image);
    if (!changes.length || apply(applyContent(question, changes), report)) close();
  }

  return <>
    {input}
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
            {controls}
          </>}
        </fieldset>
        {feedback}
        <footer>
          <button type="button" className="site-control px-3" onClick={close}>取消</button>
          <button type="button" className="workspace-primary" onClick={submit} disabled={uploading || !!invalid}>应用</button>
        </footer>
      </div>
    </Modal>}
  </>;
}
