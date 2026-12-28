import { expect, type Page } from "@playwright/test";
import type { components } from "../src/lib/api-schema";

export async function setHomeNote(owner: Page, path: string, selected: boolean) {
  let previous: string | undefined;
  if (selected) {
    const response = await owner.request.get("/api/v1/notes");
    expect(response.status()).toBe(200);
    const feed: components["schemas"]["NoteFeed"] = await response.json();
    previous = feed.featured?.code;
  }
  const resource = `/api/v1/workspace${path}`;
  const response = await owner.request.get(resource);
  expect(response.status()).toBe(200);
  const { revision }: components["schemas"]["NoteDraft"] = await response.json();
  const updated = await owner.request.put(`${resource}/home`, {
    data: { revision, selected, previous },
  });
  expect(updated.status()).toBe(204);
}
