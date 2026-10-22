import { expect, type Locator } from "@playwright/test";

/** Selects a visually hidden (sr-only) radio the way a user does: by clicking its label. */
export async function chooseRadio(radio: Locator) {
  const id = await radio.getAttribute("id");
  await radio.page().locator(`label[for="${id}"]`).click();
  await expect(radio).toBeChecked();
}
