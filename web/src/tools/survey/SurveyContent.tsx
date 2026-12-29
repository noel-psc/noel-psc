import { createContext, useContext, useLayoutEffect, useState } from "react";
import type { SurveyImage, SurveyLanguage, SurveyMark } from "./api";
import { textRuns } from "./core/content";
import "./survey-content.css";

export function FormattedText({ text, marks }: { text: string; marks?: SurveyMark[] }) {
  if (!marks?.length) return text;
  return textRuns(text, marks).map(({ text: value, style }, index) => {
    switch (style) {
      case "bold": return <strong className="survey-bold" key={index}>{value}</strong>;
      case "italic": return <em key={index}>{value}</em>;
      case "underline": return <u key={index}>{value}</u>;
      default: return value;
    }
  });
}

interface Presentation {
  respondent: boolean;
  english: boolean;
  waitForImage: () => () => void;
}

// An author preview must never pass a private image ID to the public host.
export const SurveyPresentation = createContext<Presentation | null>(null);

interface ImageProps {
  image: SurveyImage;
  control?: string;
  review?: boolean;
  publicCover?: SurveyLanguage;
}

export function SurveyFigure(props: ImageProps) {
  const view = useContext(SurveyPresentation);
  return <Picture key={props.image.id} {...props} view={view}/>;
}

function Picture({ image, control, review, publicCover, view }: ImageProps & { view: Presentation | null }) {
  const [status, setStatus] = useState<"waiting" | "failed" | "ready">("waiting");
  const failed = status === "failed";
  // A branch that reappears must load again, even if the same URL was shown
  // earlier or is also used by a different choice. Review is not a page load.
  const wait = !review && !publicCover && status !== "ready" ? view?.waitForImage : undefined;
  useLayoutEffect(() => wait?.(), [wait]);
  const base = publicCover ? "/api/v1/forms/covers/" : view?.respondent ? "/api/v1/forms/images/" : "/api/v1/workspace/survey-images/";
  const english = publicCover ? publicCover === "en" : view?.english;
  const content = <>
    {failed ? <span role="img" aria-label={image.alt}>{image.alt}</span> :
      <img src={base + encodeURIComponent(image.id)} alt={image.alt} referrerPolicy="no-referrer"
        onLoad={wait ? () => setStatus("ready") : undefined} onError={() => setStatus("failed")}/>}
    {image.caption && <span className="survey-caption"><bdi>{image.caption}</bdi></span>}
  </>;
  return <span className="survey-figure">
    {control ? <label htmlFor={control}>{content}</label> : content}
    {failed && <span className="survey-image-error" role="alert">
      {english ? "Image unavailable." : publicCover ? "封面未加载。" : "插图未加载。"}
      <button type="button" className="sq-action" onClick={() => setStatus("waiting")}>
        {english ? "Retry image" : "重新加载图片"}
      </button>
    </span>}
  </span>;
}
