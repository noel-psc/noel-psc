// Semantic errors use the same field paths regardless of the original notation.
export interface FileSource {
  value: unknown;
  lines: Map<string, number>;
}

export class SurveyFileError extends Error {
  constructor(message: string, readonly path = "", readonly line?: number) {
    super(message);
  }
}
