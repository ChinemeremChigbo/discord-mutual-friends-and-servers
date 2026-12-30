import { expect, test } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 860, height: 600 });
  await page.addInitScript(() => {
    let job = 0,
      polls = 0;
    const servers = [
      { id: "10", name: "Games" },
      { id: "20", name: "Music" },
    ];
    const body = JSON.stringify({
      Games: {
        Sam: { is_friend: true, mutual_friends: [], mutual_servers: [] },
        Alex: {
          is_friend: false,
          mutual_friends: ["Sam"],
          mutual_servers: ["Music"],
        },
      },
      Music: {
        Alex: {
          is_friend: false,
          mutual_friends: ["Sam"],
          mutual_servers: ["Games"],
        },
      },
    });
    Object.defineProperty(window, "pywebview", {
      value: {
        api: {
          initial_file: async () => null,
          collection_options: async () => ({
            savedToken: false,
            output: "output",
            welcome: true,
          }),
          connect_account: async (token: string, signIn: boolean) => {
            if (!signIn && token !== "fake-account")
              throw new Error("Discord rejected this token.");
            (window as any).signIn = signIn;
            return ++job;
          },
          scan_account: async (options: unknown) => {
            (window as any).selection = options;
            polls = 0;
            return ++job;
          },
          collection_status: async () => {
            if (!(window as any).selection) return { state: "ready", servers };
            if ((window as any).fail)
              return { state: "error", message: "Lost the connection." };
            if (polls++ < 2 || (window as any).hold)
              return {
                state: "running",
                done: 1,
                total: 2,
                server: "Music",
                members: 100,
                ...(window as any).details,
              };
            return {
              state: "complete",
              body,
              message: "Scan complete. Saved four JSON files in output.",
              clean: true,
              ...(window as any).result,
            };
          },
          cancel_collection: async (value: number) => {
            (window as any).cancelled = value;
          },
          export_reports: async (text: string) =>
            text === body ? "Saved-folder" : null,
        },
      },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("dialog")).toBeVisible();
});

test("show the roster for a single server without friendship links", async ({
  page,
}) => {
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Cancel" })
    .click();
  await page.locator("input[type=file]").setInputFiles({
    name: "server_info.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify({
        Games: {
          Sam: { is_friend: false, mutual_friends: [], mutual_servers: [] },
        },
      }),
    ),
  });
  await expect(page.getByRole("region", { name: "All members" })).toContainText(
    "Sam",
  );
  await expect(page.getByRole("main")).toContainText(
    "No friendships or other shared servers",
  );
});

test("connect, choose servers and options, recover, scan and save", async ({
  page,
}) => {
  const dialog = page.getByRole("dialog");
  const connect = dialog.getByRole("button", { name: "Connect" });
  await expect(dialog).not.toContainText("Bot");
  const signIn = dialog.getByRole("button", { name: /signing in with Chrome/ });
  await signIn.hover();
  if (process.env.PREVIEW) await page.screenshot({ path: "build/connect.png" });
  // The hover fill needs room at the sides while the label stays level with the field.
  const padding = await signIn.evaluate((el) =>
    parseFloat(getComputedStyle(el).paddingLeft),
  );
  expect(padding).toBeGreaterThanOrEqual(8);
  const field = await dialog.getByLabel("Discord token").boundingBox();
  expect((await signIn.boundingBox())!.x + padding).toBeCloseTo(field!.x, 0);

  await connect.click();
  await expect(dialog.getByRole("alert")).toContainText("Enter your token");
  await dialog.getByLabel("Discord token").fill("wrong");
  await connect.click();
  await expect(dialog.getByRole("alert")).toContainText("rejected");
  await dialog.getByLabel("Discord token").fill("fake-account");
  await connect.click();
  await expect(dialog.getByText("Continue")).toBeDisabled();
  await dialog.getByLabel("Find a server").fill("music");
  await dialog.getByLabel(/Music/).check();
  await expect(dialog).toContainText("1 server selected");
  await dialog.getByRole("button", { name: "Clear" }).click();
  await dialog.getByRole("button", { name: "Select all" }).click();
  await expect(dialog).toContainText("2 servers selected");
  await dialog.getByText("Continue").click();
  await expect(dialog).toContainText("1 hour 35 minutes");
  await dialog.getByLabel("Seconds between members").fill("4");
  await dialog.getByLabel("Members per server").fill("250");
  await dialog.getByLabel("Channels (optional)").fill("#general, help");
  if (process.env.PREVIEW) await page.screenshot({ path: "build/options.png" });

  const start = dialog.getByText("Start scan");
  await page.evaluate(() => {
    (window as any).fail = true;
  });
  await start.click();
  await expect(dialog.getByRole("alert")).toContainText("Lost the connection");
  await page.evaluate(() => {
    (window as any).fail = false;
    (window as any).hold = true;
    (window as any).details = { of: 250 };
  });
  await start.click();
  await expect(dialog.getByRole("status")).toContainText("Reading Music");
  await expect(dialog.getByRole("status")).toContainText(
    "100 of 250 members read here",
  );
  await expect(dialog.getByRole("progressbar")).toHaveAttribute("value", "1");
  if (process.env.PREVIEW)
    await page.screenshot({ path: "build/collecting.png" });
  await page.evaluate(() => {
    (window as any).details = { of: 250, pause: 300 };
  });
  await expect(dialog.getByRole("status")).toContainText(
    "Pausing for 5 minutes",
  );
  // A stray Escape asks first, because a scan can take hours.
  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("Stop this scan?");
  await dialog.getByRole("button", { name: "Keep scanning" }).click();
  expect(await page.evaluate(() => (window as any).cancelled)).toBeUndefined();
  await page.evaluate(() => {
    (window as any).hold = false;
  });
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).selection)).toEqual({
    servers: ["10", "20"],
    channels: ["general", "help"],
    sleep: 4,
    timeout: 0,
    maxMembers: 250,
    save: true,
  });
  await expect(page.getByRole("status")).toContainText("Saved four JSON files");
  await expect(
    page.getByRole("region", { name: "Mutual friends" }),
  ).toContainText("Sam");
  await expect(
    page.getByRole("region", { name: "Mutual servers" }),
  ).toContainText("Music");
  await expect(page.locator("header")).toBeInViewport();
  expect(
    await page
      .locator("header")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.getByRole("button", { name: "Export reports" }).click();
  await expect(page.getByRole("status")).toContainText("Saved-folder");
  await page.getByRole("button", { name: "Collect", exact: true }).click();
  await expect(dialog.getByLabel("Discord token")).toHaveValue("");
});

test("sign in with Chrome and keep warnings on screen", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: /signing in with Chrome/ }).click();
  await dialog.getByLabel(/Games/).check();
  expect(await page.evaluate(() => (window as any).signIn)).toBe(true);
  await dialog.getByText("Continue").click();
  await page.evaluate(() => {
    (window as any).result = {
      message: "Scan complete. 3 profiles could not be read.",
      clean: false,
    };
  });
  await dialog.getByText("Start scan").click();
  await expect(page.getByRole("alert")).toContainText("3 profiles");
});

test("stop a scan and keep the open view", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Discord token").fill("fake-account");
  await dialog.getByRole("button", { name: "Connect" }).click();
  await dialog.getByLabel(/Games/).check();
  await dialog.getByText("Continue").click();
  await page.evaluate(() => {
    (window as any).hold = true;
  });
  await dialog.getByText("Start scan").click();
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await dialog.getByRole("button", { name: "Stop scan" }).click();
  await expect(dialog).toContainText("Cancelled");
  expect(await page.evaluate(() => (window as any).cancelled)).toBe(2);
  await dialog.getByRole("button", { name: "Close" }).click();
  await expect(page.locator(".source")).toHaveText("Demo network");
});
