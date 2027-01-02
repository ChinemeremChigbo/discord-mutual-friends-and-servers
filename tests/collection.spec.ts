import { expect, test, type Page } from "@playwright/test";

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 860, height: 600 });
  await page.addInitScript(() => {
    let job = 0,
      polls = 0;
    const servers = [
      { id: "10", name: "Games", members: 84 },
      { id: "20", name: "Music", members: 12034 },
    ];
    (window as any).servers = servers;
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
            demo: false,
          }),
          connect_account: async (
            token: string,
            signIn: boolean,
            download: boolean,
          ) => {
            (window as any).download = download;
            if (!signIn && token !== "fake-account")
              throw new Error("Discord rejected this token.");
            (window as any).signIn = signIn;
            return ++job;
          },
          reconnect_account: async () => {
            (window as any).selection = undefined;
            (window as any).reconnects = ((window as any).reconnects ?? 0) + 1;
            return ++job;
          },
          forget_account: async () => {
            (window as any).forgotten = true;
          },
          scan_account: async (options: unknown) => {
            (window as any).selection = options;
            polls = 0;
            return ++job;
          },
          collection_status: async () => {
            if ((window as any).signInStatus)
              return (window as any).signInStatus;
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
              message: "Scan complete. Saved your results in output.",
              clean: true,
              ...(window as any).result,
            };
          },
          cancel_collection: async (value: number) => {
            (window as any).cancelled = value;
          },
          keep_results: async (text: string, pictures: unknown) => {
            (window as any).kept = JSON.parse(text);
            (window as any).keptPictures = pictures;
          },
          list_snapshots: async () => [],
          discord_folder: async () => "output",
          discord_output: async () => {
            if ((window as any).missing)
              throw new Error("Could not find server_info.json.");
            return body;
          },
          export_reports: async (text: string, pictures: unknown) => {
            (window as any).exported = pictures;
            return text === body ? "Saved-folder" : null;
          },
        },
      },
    });
  });
  await page.goto("/");
  await expect(page.getByRole("dialog")).toBeVisible();
});

async function connect(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByRole("button", { name: "Use a token instead" }).click();
  await dialog.getByLabel("Discord token").fill("fake-account");
  await dialog.getByRole("button", { name: "Connect", exact: true }).click();
}

test("wait for the app's functions, which arrive after the page", async ({
  page,
}) => {
  // pywebview starts with an empty api. On Windows the page can load before it's filled.
  await page.addInitScript(() => {
    const view = (window as any).pywebview;
    (window as any).later = view.api;
    view.api = {};
  });
  await page.reload();
  await expect(page.locator(".app")).toBeVisible();
  await page.evaluate(() => {
    Object.assign((window as any).pywebview.api, (window as any).later);
    window.dispatchEvent(new CustomEvent("pywebviewready"));
  });
  await expect(page.getByRole("dialog")).toContainText("Connect your account");
});

test("show the roster for a single server without friendship links", async ({
  page,
}) => {
  const file = page.locator("input[type=file]");
  await file.setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("abc"),
  });
  await expect(page.getByRole("dialog").getByRole("alert")).toContainText(
    "not valid JSON",
  );
  await file.setInputFiles({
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
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("row", { name: /Sam/ })).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Friends 0", exact: true }),
  ).toBeVisible();
  // Setup is skipped next time too.
  expect(Object.keys(await page.evaluate(() => (window as any).kept))).toEqual([
    "Games",
  ]);
});

test("setup stays open until there are results to show", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  async function tryToLeave() {
    for (let i = 0; i < 4; i++) await page.keyboard.press("Escape");
    await page.keyboard.press("ControlOrMeta+k");
    await page.mouse.click(5, 300);
    await expect(dialog).toHaveCount(1);
    await expect(dialog).toHaveAccessibleName("Set up Mutuals");
    await expect(dialog).toBeVisible();
  }
  await tryToLeave();
  await expect(dialog.getByRole("button", { name: "Close" })).toHaveCount(0);
  await expect(dialog.getByRole("button", { name: "Cancel" })).toHaveCount(0);

  await dialog.getByText("Open saved results").click();
  await expect(dialog).toHaveAccessibleName("Open saved results");
  await expect(dialog).not.toContainText("Save this network");
  if (process.env.PREVIEW) await page.screenshot({ path: "build/saved.png" });
  await page.evaluate(() => {
    (window as any).missing = true;
  });
  await dialog.getByText("Open latest").click();
  await expect(dialog.getByRole("alert")).toContainText("Could not find");
  await page.keyboard.press("Escape");
  await tryToLeave();

  await page.evaluate(() => {
    (window as any).missing = false;
  });
  await dialog.getByText("Open saved results").click();
  await dialog.getByText("Open latest").click();
  await expect(dialog).toHaveCount(0);
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Sam");

  // With results to go back to, scanning again can be closed.
  await page.getByRole("button", { name: "Scan again" }).click();
  await expect(dialog).toHaveAccessibleName("Scan your servers");
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.locator(".source")).toHaveText("Discord output");
});

test("connect, choose servers and options, recover, scan and save", async ({
  page,
}) => {
  const dialog = page.getByRole("dialog");
  const connect = dialog.getByRole("button", { name: "Connect", exact: true });
  await expect(dialog).not.toContainText("Bot");
  await dialog.getByRole("button", { name: "Use a token instead" }).click();
  await expect(dialog.getByLabel("Discord token")).toBeFocused();
  const signIn = dialog.getByRole("button", { name: "Sign in with Chrome" });
  await signIn.hover();
  if (process.env.PREVIEW) await page.screenshot({ path: "build/token.png" });
  // The other way in is plain text, centred under the main button.
  const middle = (box: { x: number; width: number } | null) =>
    box!.x + box!.width / 2;
  const main = await connect.boundingBox(),
    link = await signIn.boundingBox();
  expect(middle(link)).toBeCloseTo(middle(main), 0);
  expect(link!.y).toBeGreaterThan(main!.y + main!.height);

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
  await expect(dialog).toContainText("about 21 hours for ~12,000 members");
  await dialog.getByLabel("Seconds between members").fill("4");
  await dialog.getByLabel("Members per server").fill("250");
  await expect(dialog).toContainText(
    "about 38 minutes for 334 members, with a 5-minute pause after every 100",
  );
  await expect(dialog).toContainText("longer if Discord slows the scan");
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
    "100 of 250 members · server 2 of 2",
  );
  await expect(dialog.getByRole("status")).toContainText(
    /About \d+ minutes left/,
  );
  if (process.env.PREVIEW)
    await page.screenshot({ path: "build/collecting.png" });
  await page.evaluate(() => {
    (window as any).details = { of: 250, pause: 300, age: 100 };
  });
  await expect(dialog.getByRole("status")).toContainText("Resuming in 3:20");
  await page.evaluate(() => {
    (window as any).details = { of: 250, asked: 184, wait: 150, age: 20 };
  });
  await expect(dialog.getByRole("status")).toContainText(
    "Discord asked us to slow down. Resuming in 2:10",
  );
  if (process.env.PREVIEW) await page.screenshot({ path: "build/wait.png" });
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
  await expect(page.getByRole("status")).toContainText("Saved your results");
  await expect(page.locator('.graph[data-ready="true"]')).toBeVisible();
  await page.getByRole("button", { name: "List", exact: true }).click();
  await expect(page.getByRole("main")).toContainText("Sam");
  await expect(page.getByRole("main")).toContainText("Music");
  await expect(page.locator("header")).toBeInViewport();
  expect(
    await page
      .locator("header")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  await page.getByRole("button", { name: "Export reports" }).click();
  await expect(page.getByRole("status")).toContainText("Saved-folder");
  await page.getByRole("button", { name: "Scan again" }).click();
  await dialog.getByRole("button", { name: "Use another account" }).click();
  await dialog.getByRole("button", { name: "Use a token instead" }).click();
  await expect(dialog.getByLabel("Discord token")).toHaveValue("");
});

test("scan again without signing in again", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  const again = page.getByRole("banner").getByText("Scan again");
  const other = dialog.getByRole("button", { name: "Use another account" });
  const answer = (status?: object) =>
    page.evaluate((status) => {
      (window as any).signInStatus = status;
    }, status);
  await connect(page);
  await dialog.getByLabel(/Games/).check();
  await dialog.getByText("Continue").click();
  await expect(other).toHaveCount(0);
  await dialog.getByText("Start scan").click();
  await expect(dialog).toHaveCount(0);

  // Straight to the servers, without showing the sign-in step.
  await answer({ state: "running" });
  await again.click();
  await expect(dialog.getByRole("status")).toContainText("Finding your");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(dialog).toHaveCount(0);
  await answer();
  await again.click();
  await expect(dialog).toContainText("Choose servers");
  await expect(dialog.getByLabel(/Games/)).toBeChecked();
  expect(await page.evaluate(() => (window as any).reconnects)).toBe(2);
  if (process.env.PREVIEW) await page.screenshot({ path: "build/again.png" });
  await dialog.getByRole("button", { name: "Close" }).click();

  // Being offline keeps the sign-in, ready for another try.
  await answer({ state: "error", message: "Could not reach Discord." });
  await again.click();
  await expect(dialog.getByRole("alert")).toContainText("Could not reach");
  await expect(dialog).toContainText("You’re signed in to Discord");
  if (process.env.PREVIEW) await page.screenshot({ path: "build/offline.png" });
  await answer();
  await dialog.getByRole("button", { name: "Try again" }).click();
  await expect(dialog).toContainText("Choose servers");
  await dialog.getByRole("button", { name: "Close" }).click();

  // If Discord ended the session, it says so and asks for a new sign-in.
  await answer({ state: "error", message: "Discord ended it.", token: true });
  await again.click();
  await expect(dialog.getByRole("alert")).toContainText("Discord ended it");
  await expect(other).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Sign in with Chrome" }),
  ).toBeVisible();

  await answer();
  await connect(page);
  await expect(dialog).toContainText("Choose servers");
  await other.click();
  await expect(dialog).toContainText("Connect your account");
  expect(await page.evaluate(() => (window as any).forgotten)).toBe(true);
  await expect(
    dialog.getByRole("listitem").getByRole("button", { name: "Servers" }),
  ).toBeDisabled();
});

test("explain how to find a token", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByText("How do I find my token?")).toHaveCount(0);
  await dialog.getByRole("button", { name: "Use a token instead" }).click();
  await expect(dialog.getByText("Request headers")).toBeHidden();
  await dialog.getByText("How do I find my token?").click();
  await expect(dialog.getByText("Request headers")).toBeVisible();
  const picture = dialog.getByRole("img", { name: /Authorization/ });
  await picture.scrollIntoViewIfNeeded();
  expect(
    await picture.evaluate((img: HTMLImageElement) => img.naturalWidth),
  ).toBeGreaterThan(500);
  await expect(
    dialog.getByRole("link", { name: "discord.com/app" }),
  ).toHaveAttribute("target", "_blank");
  if (process.env.PREVIEW) {
    await page.screenshot({ path: "build/guide-picture.png" });
    await dialog.getByLabel("Discord token").scrollIntoViewIfNeeded();
    await page.screenshot({ path: "build/guide.png" });
  }
  await dialog.getByRole("button", { name: "Sign in with Chrome" }).click();
  await expect(dialog.getByLabel("Discord token")).toHaveCount(0);
  await expect(dialog.getByText("How do I find my token?")).toHaveCount(0);
  await expect(
    dialog.getByRole("button", { name: "Use a token instead" }),
  ).toBeFocused();
});

test("show server sizes and offer a limit before a long scan", async ({
  page,
}) => {
  const dialog = page.getByRole("dialog");
  await page.evaluate(() => {
    (window as any).servers.push(
      { id: "30", name: "Games", members: null },
      { id: "40", name: "Solo", members: 1 },
    );
  });
  await connect(page);
  const row = (id: string) => dialog.getByTitle("Server ID " + id);
  await expect(row("20")).toContainText("~12,000 members");
  await expect(row("20")).not.toContainText("20");
  await expect(row("40")).toContainText(/1 member$/);
  // Only servers that share a name need their ID.
  await expect(row("10")).toContainText("10");
  await expect(row("30")).toContainText("size unknown");

  await row("10").getByRole("checkbox").check();
  await expect(dialog).toContainText("1 server selected · 84 members");
  await expect(dialog).not.toContainText("takes about");
  await row("20").getByRole("checkbox").check();
  await expect(dialog).toContainText("This takes about 21 hours.");
  if (process.env.PREVIEW) await page.screenshot({ path: "build/servers.png" });
  // The buttons stay on screen in the smallest window.
  await expect(dialog.getByText("Continue")).toBeInViewport({ ratio: 1 });
  await row("30").getByRole("checkbox").check();
  await expect(dialog).toContainText("at least ~12,000 members");
  await row("30").getByRole("checkbox").uncheck();

  await dialog.getByRole("button", { name: "Limit to 100 members" }).click();
  await expect(dialog).toContainText(
    "Limited to 100 members per server. Takes about 15 minutes.",
  );
  if (process.env.PREVIEW) await page.screenshot({ path: "build/limited.png" });
  await dialog.getByRole("button", { name: "Remove limit" }).click();
  await expect(dialog).toContainText("about 21 hours");
  await row("20").getByRole("checkbox").uncheck();
  await expect(dialog).not.toContainText("takes about");
  await row("20").getByRole("checkbox").check();
  await dialog.getByRole("button", { name: "Limit to 100 members" }).click();
  await dialog.getByText("Continue").click();
  await expect(dialog.getByLabel("Members per server")).toHaveValue("100");
  await expect(dialog).toContainText("about 15 minutes for 184 members, with");
  await dialog.getByText("Start scan").click();
  await expect(dialog).toHaveCount(0);
  expect(await page.evaluate(() => (window as any).selection.maxMembers)).toBe(
    100,
  );
});

test("show progress while scanning a single server", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  const show = (details: object) =>
    page.evaluate((d) => {
      (window as any).hold = true;
      (window as any).details = {
        server: "Games",
        done: 0,
        total: 1,
        members: 0,
        ...d,
      };
    }, details);
  await connect(page);
  await dialog.getByLabel(/Games/).check();
  await dialog.getByText("Continue").click();
  await show({});
  await dialog.getByText("Start scan").click();
  const status = dialog.getByRole("status");
  const bar = dialog.getByRole("progressbar", { name: "Scan progress" });
  const value = () =>
    bar.evaluate((el: HTMLProgressElement) => (el.value * 1e6) / el.max);

  await expect(status).toContainText("Reading Games");
  await expect(status).toContainText("Finding members…");
  await expect(status).toContainText("About 5 minutes left");
  await show({ found: 40, quiet: 0.4 });
  await expect(status).toContainText("Finding members… 40 so far");

  // The bar stops, and the text says why, when Discord goes quiet.
  await show({ found: 40, quiet: 30 });
  await expect(status).toContainText("Waiting for Discord to send");
  await expect(status).toContainText("Estimating time left…");
  if (process.env.PREVIEW) await page.screenshot({ path: "build/waiting.png" });
  const stopped = await value();
  await page.waitForTimeout(700);
  expect(await value()).toBe(stopped);
  await show({ found: 0, quiet: 0.4, retry: true });
  await expect(status).toContainText("Trying another way");

  // With only one server, it still moves between members.
  await show({ members: 12, of: 84, rate: 3.4 });
  await expect(status).toContainText("12 of 84 members");
  await expect(status).not.toContainText("server 1");
  await expect(status).toContainText("About 4 minutes left");
  const before = await value();
  await expect.poll(value).toBeGreaterThan(before);
  await show({ members: 83, of: 84, rate: 3.4, age: 1 });
  await expect(status).toContainText("Less than a minute left");
  expect(await value()).toBeGreaterThan(200000);
});

test("move between setup steps with their numbers", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  const step = (name: string) =>
    dialog.getByRole("listitem").getByRole("button", { name });
  // Each step opens only once the ones before it are done.
  await expect(step("Servers")).toBeDisabled();
  await expect(step("Options")).toBeDisabled();
  await connect(page);
  await expect(step("Servers")).toHaveAttribute("aria-current", "step");
  await expect(step("Options")).toBeDisabled();
  await dialog.getByLabel(/Games/).check();

  await step("Options").click();
  await dialog.getByLabel("Members per server").fill("50");
  await step("Connect").hover();
  if (process.env.PREVIEW) await page.screenshot({ path: "build/steps.png" });
  await step("Connect").click();
  await expect(dialog).toContainText("Connect your account");
  // Going back keeps the connection, the selection and the options.
  await step("Servers").click();
  await expect(dialog.getByLabel(/Games/)).toBeChecked();
  await step("Options").click();
  await expect(dialog.getByLabel("Members per server")).toHaveValue("50");

  await page.evaluate(() => {
    (window as any).hold = true;
  });
  await dialog.getByText("Start scan").click();
  await expect(dialog.getByRole("status")).toContainText("Reading Music");
  for (const name of ["Connect", "Servers", "Options"])
    await expect(step(name)).toBeDisabled();
});

test("sign in to Discord and keep warnings on screen", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  const signIn = dialog.getByRole("button", { name: "Sign in with Chrome" });
  await expect(signIn).toBeFocused();
  if (process.env.PREVIEW) await page.screenshot({ path: "build/connect.png" });
  await signIn.click();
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

test("offer a temporary Chrome when none opens", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  const answer = (status: object) =>
    page.evaluate((status) => {
      (window as any).signInStatus = status;
    }, status);
  await answer({ state: "running" });
  await dialog.getByRole("button", { name: "Sign in with Chrome" }).click();
  await expect(dialog.getByRole("status")).toContainText("Chrome opens in a");
  expect(await page.evaluate(() => (window as any).download)).toBe(false);
  if (process.env.PREVIEW) await page.screenshot({ path: "build/chrome.png" });

  // Nothing downloads until the user agrees.
  await answer({ state: "error", message: "No Chrome", download: true });
  await expect(dialog.getByRole("alert")).toContainText("about 220 MB");
  if (process.env.PREVIEW) await page.screenshot({ path: "build/offer.png" });
  await answer({ state: "running" });
  await dialog.getByRole("button", { name: "Download Chrome" }).click();
  await expect(dialog.getByRole("status")).toContainText("Downloading Chrome");
  expect(await page.evaluate(() => (window as any).download)).toBe(true);
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(
    dialog.getByRole("button", { name: "Download Chrome" }),
  ).toBeVisible();

  await dialog.getByRole("button", { name: "Download Chrome" }).click();
  await answer({ state: "error", message: "Paste a token.", token: true });
  await expect(dialog.getByRole("alert")).toContainText("Paste a token");
  await expect(dialog.getByLabel("Discord token")).toBeFocused();
  // Choosing the token declines the download.
  await dialog.getByRole("button", { name: "Sign in with Chrome" }).click();
  await expect(dialog).not.toContainText("220 MB");
});

test("stop a scan and return to setup", async ({ page }) => {
  const dialog = page.getByRole("dialog");
  await connect(page);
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
  await page.keyboard.press("Escape");
  await expect(dialog).toContainText("Scan options");
});

const code = "123456789012345678/" + "0".repeat(32);
const pictures = { people: { Sam: code, Alex: code }, servers: {} };

async function openSaved(page: Page) {
  const dialog = page.getByRole("dialog");
  await dialog.getByText("Open saved results").click();
  await dialog.getByText("Open latest").click();
  await expect(dialog).toHaveCount(0);
  await expect(page.locator('.graph[data-ready="true"]')).toBeVisible();
}

test("say when pictures can't load", async ({ page }) => {
  await page.route("https://cdn.discordapp.com/**", (route) => route.abort());
  await page.evaluate((pictures) => {
    (window as any).pywebview.api.discord_pictures = async () => pictures;
  }, pictures);
  await openSaved(page);
  const banner = page.locator(".banner");
  await expect(banner).toContainText("Check your connection");
  await banner.getByRole("button", { name: "Dismiss" }).click();
  await expect(banner).toHaveCount(0);
});

test("pictures go wherever the results go", async ({ page }) => {
  await page.route("https://cdn.discordapp.com/**", (route) => route.abort());
  await page.evaluate((pictures) => {
    const view = window as any,
      saved: string[] = [];
    view.result = { pictures };
    view.pywebview.api.discord_pictures = async () => pictures;
    view.pywebview.api.list_snapshots = async () =>
      saved.map((_, i) => ({ id: i, name: "Copy", created: 0 }));
    view.pywebview.api.save_snapshot = async (_: string, body: string) =>
      saved.push(body);
    view.pywebview.api.load_snapshot = async (id: number) => saved[id];
  }, pictures);
  const value = (key: string) => page.evaluate((k) => (window as any)[k], key);
  const list = () =>
    page.getByRole("button", { name: "List", exact: true }).click();
  const exported = async () => {
    await page.evaluate(() => ((window as any).exported = undefined));
    await page.getByRole("button", { name: "Export reports" }).click();
    await expect.poll(() => value("exported")).toEqual(pictures);
  };
  await openSaved(page);
  expect(await value("keptPictures")).toEqual(pictures);
  await list();
  await exported();

  const source = page.locator(".source");
  await source.click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await page.locator(".snapshot .row").click();
  await list();
  await exported();
});
