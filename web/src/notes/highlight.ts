import { common, createLowlight } from "lowlight";

export const lowlight = createLowlight(common);
export const codeLanguages: string[] = lowlight.listLanguages();
