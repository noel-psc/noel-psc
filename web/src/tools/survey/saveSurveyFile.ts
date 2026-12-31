const mediaTypes = { md: "text/markdown", json: "application/json", csv: "text/csv" };

type SurveyFile = [keyof typeof mediaTypes, string | string[]] | ["png", Blob] | ["xlsx", Blob] | ["zip", Blob];

export function saveSurveyFile(title: string, ...[format, content]: SurveyFile) {
  const name = Array.from(title.trim()).slice(0, 96).join("").replace(/[\\/:*?"<>|]/g, "_");
  const link = document.createElement("a");
  link.download = `${name}.${format}`;
  const file = format === "zip" || format === "png" || format === "xlsx" ? content : new Blob(typeof content === "string" ? [content] : content, {
    type: `${mediaTypes[format]};charset=utf-8`,
  });
  link.href = URL.createObjectURL(file);
  link.click();
  URL.revokeObjectURL(link.href);
}
