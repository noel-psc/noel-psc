import { useId, useState } from "react";
import { Modal } from "../../components/Modal";
import type { SurveyAppearance, SurveyDefinition, SurveyImage, SurveyLanguage } from "./api";
import { imageIssue } from "./contentEditing";
import { emptyPreview, SurveyPreview, type PreviewState } from "./Respondent";
import { SurveyFigure } from "./SurveyContent";
import { useSurveyImageEditor } from "./SurveyContentEditor";
import { SurveyOpening } from "./SurveyLook";
import { editionFor } from "./surveyModel";
import { useWidePreview } from "./useSurveyEditing";
import "./survey-appearance-editor.css";

const choices = [
  ["palette", "色板", [[undefined, "素纸"], ["cyanotype", "蓝晒"], ["letter", "信笺"]]],
  ["font", "标题字体", [[undefined, "默认"], ["serif", "宋体"]]],
  ["layout", "页内填写", [[undefined, "连续"], ["focus", "逐题"]]],
  ["progress", "本页进度", [[undefined, "数字"], ["bar", "进度线"], ["hidden", "隐藏"]]],
] as const;

interface AppearanceProps {
  definition: SurveyDefinition;
  language: SurveyLanguage;
  visible: boolean;
  close: () => void;
  onUnauthorized: () => void;
  apply: (next: SurveyDefinition, report: (message: string) => void) => boolean;
}

function withAppearance(definition: SurveyDefinition, appearance?: SurveyAppearance): SurveyDefinition {
  if (appearance === definition.appearance) return definition;
  if (appearance) return { ...definition, format: "noel-survey/3", appearance };
  const next = { ...definition };
  delete next.appearance;
  return next;
}

function coverIssue(label: string, image?: SurveyImage) {
  const problem = image && imageIssue(image);
  return problem && `${label}　${problem}`;
}

// Restore identity when edits cancel out, including whitespace trimmed on save.
function cleanCover(image?: SurveyImage, original?: SurveyImage) {
  if (!image || image === original) return image;
  const alt = image.alt.trim();
  const caption = image.caption?.trim() || undefined;
  if (image.id === original?.id && alt === original.alt && caption === original.caption) return original;
  if (image.alt === alt && image.caption === caption) return image;
  return { id: image.id, alt, ...(caption && { caption }) };
}

export function SurveyAppearanceEditor({ definition, language, visible, close, onUnauthorized, apply }: AppearanceProps) {
  const prefix = useId();
  const { wide } = useWidePreview();
  const [candidate, setCandidate] = useState(definition.appearance);
  const [edition, selectEdition] = useState<SurveyLanguage>(definition.english ? language : "zh");
  const [view, setView] = useState<"settings" | "opening" | "questions">("settings");
  const [trials, setTrials] = useState<Partial<Record<SurveyLanguage, PreviewState>>>({});
  const preview = wide && view === "settings" ? "opening" : view;
  const settings = wide || preview === "settings";
  const trial = trials[edition] ?? { ...emptyPreview, language: edition };
  const english = edition === "en";
  const key = english ? "englishCover" : "cover";
  const image = candidate?.[key];
  const zhIssue = coverIssue(definition.english ? "中文封面" : "封面", candidate?.cover);
  const enIssue = coverIssue("英文封面", candidate?.englishCover);
  const invalid = english ? enIssue || zhIssue : zhIssue || enIssue;
  const { input, controls, feedback, uploading, report } = useSurveyImageEditor({
    image, cover: true, invalid, onUnauthorized, close, change: next => change(key, next),
  });

  function change<K extends keyof SurveyAppearance>(field: K, value: SurveyAppearance[K]) {
    report("");
    const next = { ...candidate };
    if (value === undefined) delete next[field];
    else next[field] = value;
    setCandidate(Object.keys(next).length ? next : undefined);
  }
  function submit() {
    const original = definition.appearance;
    const cover = cleanCover(candidate?.cover, original?.cover);
    const englishCover = cleanCover(candidate?.englishCover, original?.englishCover);
    if (candidate?.palette === original?.palette && candidate?.font === original?.font && candidate?.progress === original?.progress &&
      candidate?.layout === original?.layout && cover === original?.cover && englishCover === original?.englishCover) return close();
    const next = candidate && { ...candidate, ...(cover && { cover }), ...(englishCover && { englishCover }) };
    if (apply(withAppearance(definition, next), report)) close();
  }
  function updateTrial(state: PreviewState) {
    setTrials({ ...trials, [edition]: state });
  }

  return <>
    {input}
    {visible && <Modal title="填写外观" wide={wide} onClose={close}>
      <div className="sq-appearance" data-split={wide}>
        <div className="respondent-settings sq-appearance-tabs">
          {definition.english && <div role="group" aria-label="封面与预览语言">
            {(["zh", "en"] as const).map(value => <button key={value} type="button" aria-pressed={edition === value}
              disabled={uploading} onClick={() => {
                if (edition === value) return;
                report("");
                selectEdition(value);
              }}>{value === "en" ? "英文版" : "中文版"}</button>)}
          </div>}
          <div role="group" aria-label="填写预览">
            {!wide && <button type="button" aria-pressed={preview === "settings"} onClick={() => setView("settings")}>设置</button>}
            <button type="button" aria-pressed={preview === "opening"} onClick={() => setView("opening")}>卷首</button>
            <button type="button" aria-pressed={preview === "questions"} onClick={() => setView("questions")}>题页</button>
          </div>
        </div>
        <div className="sq-appearance-body">
          <fieldset className="sq-appearance-options" aria-label="外观设置" hidden={!settings} disabled={uploading}>
            {choices.map(([field, label, options]) => <fieldset key={field}>
              <legend>{label}</legend>
              <div className="sq-appearance-choices" data-choice={field}>
                {options.map(([value, text]) => <label key={text}>
                  <input type="radio" name={`${prefix}-${field}`} value={value ?? "default"} checked={candidate?.[field] === value}
                    onChange={() => change(field, value)}/>{text}
                </label>)}
              </div>
            </fieldset>)}
            <fieldset className="sq-appearance-cover">
              <legend>{definition.english ? english ? "英文封面" : "中文封面" : "卷首封面"}</legend>
              <p>持有邀请链接的人在同意前就能看到封面。</p>
              {definition.english && <p>两版共用外观，封面分别上传。未上传的版本不显示封面。</p>}
              {settings && preview !== "opening" && image && <SurveyFigure image={image}/>}
              {controls}
            </fieldset>
          </fieldset>
          {preview !== "settings" && <div className="sq-reader" role="region" tabIndex={0}
            aria-label={preview === "opening" ? "卷首预览" : "题页预览"} key={`${edition}-${preview}-${trial.done}`}>
            {preview === "opening" ? <SurveyOpening title={editionFor(definition, edition).title} language={edition} appearance={candidate}/> : <>
              {trial.done && <button type="button" className="sq-action" onClick={() => updateTrial({ ...emptyPreview, language: edition })}>重新试填</button>}
              <SurveyPreview definition={withAppearance(definition, candidate)} state={trial} onChange={updateTrial} settingsHost={null}/>
            </>}
          </div>}
        </div>
        {feedback}
        <footer>
          <button type="button" className="sq-action" disabled={uploading} title="清除所有外观设置和封面"
            onClick={() => { report(""); setCandidate(undefined); }}>恢复默认</button>
          <button type="button" className="site-control px-3" onClick={close}>取消</button>
          <button type="button" className="workspace-primary" disabled={uploading || !!invalid} onClick={submit}>应用</button>
        </footer>
      </div>
    </Modal>}
  </>;
}
