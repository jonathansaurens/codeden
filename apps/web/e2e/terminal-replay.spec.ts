import { expect, type Page, test } from "@playwright/test";

/**
 * Re-attaching to a terminal replays its history into a fresh view. Queries in that history
 * (background colour, cursor position: shell themes and CLIs ask them) must not be answered
 * again, or the answers reach the shell as typed input (`11;rgb:…;1R` at the prompt).
 */
const launchUrl = () => {
  const url = process.env.CODEDEN_E2E_LAUNCH_URL;
  if (!url) throw new Error("global setup did not start a server");
  return url;
};

const terminalText = (page: Page) =>
  page
    .locator(".xterm-rows")
    .textContent()
    .then((t) => t ?? "");

test("a re-attached terminal doesn't answer the queries in its history", async ({ page }) => {
  await page.goto(launchUrl());
  await expect(page).toHaveURL(/\/setup$/);
  await page.getByRole("button", { name: "Skip setup" }).click();
  await page.getByRole("button", { name: "Add project" }).first().click();
  const dialog = page.getByRole("dialog");
  const path = dialog.getByLabel("Folder path");
  await path.fill(process.env.CODEDEN_E2E_REPO ?? "");
  await path.press("Enter");
  await dialog.getByRole("button", { name: "Add project" }).click();
  // A new project opens its New session view; the terminal belongs to a session.
  await expect(page).toHaveURL(/\/projects\/[^/]+\/new$/);
  const draft = page.getByTestId("new-session");
  await draft.getByLabel("Message", { exact: true }).fill("Say hello");
  await draft.getByLabel("Message", { exact: true }).press("Enter");
  await expect(page).toHaveURL(/\/sessions\//);
  await expect(page.getByText("Echo: Say hello")).toBeVisible();

  const terminal = page.getByTestId("terminal");
  await test.step("a program asks the terminal its colour and cursor position", async () => {
    await page.getByRole("tab", { name: "Terminal" }).click();
    await expect(terminal.locator(".xterm-rows")).toBeVisible();
    await expect
      .poll(async () => (await terminalText(page)).trim().length, { timeout: 30_000 })
      .toBeGreaterThan(0);
    await terminal.click();
    // The program reads the answers itself, as a theme or CLI does.
    await page.keyboard.type(
      `printf '\\033]11;?\\033\\\\\\033[6n'; read -rs -t 2 -d R answer; echo "asked-$((6*7))"`,
    );
    await page.keyboard.press("Enter");
    await expect.poll(() => terminalText(page), { timeout: 30_000 }).toContain("asked-42");
    expect(await terminalText(page)).not.toContain("rgb:");
  });

  await test.step("switching away and back replays the history without answering it", async () => {
    await page.getByRole("tab", { name: "Diff" }).click();
    await expect(terminal).toHaveCount(0);
    await page.getByRole("tab", { name: "Terminal" }).click();
    await expect.poll(() => terminalText(page), { timeout: 30_000 }).toContain("asked-42");
    await terminal.click();
    await page.keyboard.type(`echo "clean-$((6*7))"`);
    await page.keyboard.press("Enter");
    await expect.poll(() => terminalText(page), { timeout: 30_000 }).toContain("clean-42");
    expect(await terminalText(page)).not.toContain("rgb:");
    expect(await terminalText(page)).not.toMatch(/command not found/);
  });
});
