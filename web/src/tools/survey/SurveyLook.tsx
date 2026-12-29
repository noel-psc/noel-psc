import type { SurveyAppearance, SurveyImage, SurveyLanguage, SurveyStyle } from "./api";
import { SurveyFigure } from "./SurveyContent";
import "./survey-look.css";

export function surveyLook(style?: SurveyStyle) {
  return { "data-design": style?.design, "data-paper": style?.palette, "data-heading": style?.font };
}

interface OpeningProps {
  title: string;
  language: SurveyLanguage;
}

export function SurveyMasthead({ title, language, cover, preview }: OpeningProps & { cover?: SurveyImage; preview?: boolean }) {
  const Heading = preview ? "h2" : "h1";
  return <header className="survey-masthead">
    <Heading className="respondent-title"><bdi>{title}</bdi></Heading>
    {cover && <SurveyFigure image={cover} publicCover={preview ? undefined : language}/>}
  </header>;
}

// The draft has no participant notice or retention date until publication.
export function SurveyOpening({ title, language, appearance }: OpeningProps & { appearance?: SurveyAppearance }) {
  return <div className="respondent" lang={language === "en" ? "en" : "zh-CN"} {...surveyLook(appearance)}>
    <div className="respondent-body">
      <SurveyMasthead title={title.trim() || (language === "en" ? "Untitled survey" : "未命名问卷")}
        language={language} cover={language === "en" ? appearance?.englishCover : appearance?.cover} preview/>
    </div>
  </div>;
}
