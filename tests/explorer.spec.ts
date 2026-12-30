import { test, expect } from "@playwright/test";
test.beforeEach(async ({ page }) => {
  await page.goto("/");
  await expect(page.locator("h1")).toHaveText("Server members");
  await page.getByRole("button", { name: "Explore", exact: true }).click();
  await expect(page.locator("h1")).toHaveText("Server map");
});
test("explore overlaps, compare a path and go back", async ({ page }) => {
  const panel = page.locator("aside");
  await expect(
    panel.getByRole("heading", { name: "Game Night & Photo Club" }),
  ).toBeVisible();
  if (process.env.PREVIEW)
    await page.screenshot({ path: "build/explorer.png" });
  await page
    .getByRole("button", {
      name: "Game Night and Trail Crew, 3 shared members",
    })
    .click();
  await expect(panel).toContainText("Game Night & Trail Crew");
  await panel.getByRole("button", { name: /Maya/ }).click();
  await expect(page.locator("h1")).toHaveText("Maya");
  if (process.env.PREVIEW) await page.screenshot({ path: "build/focus.png" });
  await panel.getByRole("button", { name: "Compare", exact: true }).click();
  await panel.getByText("Select a person or server").click();
  await page.getByPlaceholder("Find a person or server…").fill("Tess");
  await page.keyboard.press("Enter");
  await expect(panel).toContainText("Shortest known path");
  await expect(panel.locator(".steps")).toContainText("Tess");
  await panel.getByRole("button", { name: "Friends only" }).click();
  await expect(panel.locator(".steps")).not.toContainText("Membership");
  await page.keyboard.press("Escape");
  await expect(panel).toContainText("Select a person or server");
  await page.getByRole("button", { name: "Forward" }).click();
  await expect(panel).toContainText("Shortest known path");
});
test("discovery, worker layout, WebGL and global search", async ({ page }) => {
  await page.getByRole("button", { name: "Discover" }).click();
  await page.getByRole("button", { name: "Similarity" }).click();
  await expect(page.locator("summary").first()).toBeVisible();
  await page.getByRole("button", { name: "Universe" }).click();
  await expect(page.locator(".universe canvas").first()).toBeAttached({
    timeout: 15000,
  });
  if (process.env.PREVIEW)
    await page.screenshot({ path: "build/universe.png" });
  await page.keyboard.press("Control+k");
  await page.locator("dialog input").fill("Noor");
  await page.keyboard.press("Enter");
  await expect(page.locator("h1")).toHaveText("Noor");
});
test("import, save and restore a local snapshot, then delete it", async ({
  page,
}) => {
  const file = page.locator("input[type=file]");
  await file.setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("abc"),
  });
  await expect(page.getByRole("alert")).toContainText("not valid JSON");
  await file.setInputFiles("examples/network.json");
  await expect(page.locator("aside")).toContainText("Board Games");
  await page.getByRole("button", { name: "network", exact: true }).click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".snapshot")).toHaveCount(1);
  await page.getByText("Open demo").click();
  await page.getByRole("button", { name: "Demo network" }).click();
  await page.locator(".snapshot .row").click();
  await expect(page.locator("aside")).toContainText("Board Games");
  await page.locator(".source").click();
  await page.getByText("Changes", { exact: true }).click();
  await expect(page.locator(".deltas")).toContainText("Friendships");
  await page.getByLabel("Delete network").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.locator(".snapshot")).toHaveCount(0);
});
test("map controls, PNG export, and minimum desktop width", async ({
  page,
}) => {
  await page.setViewportSize({ width: 860, height: 600 });
  await page.getByLabel("Dark theme").click();
  await page.getByLabel("Zoom in").click();
  await page.getByLabel("Fit view").click();
  const point = await page.locator("[data-node]").first().boundingBox();
  await page.mouse.move(point!.x + point!.width / 2, point!.y + 30);
  await page.mouse.down();
  await page.mouse.move(point!.x + 100, point!.y + 90, { steps: 5 });
  await page.mouse.up();
  await page.getByLabel("Reset server positions").click();
  const download = page.waitForEvent("download");
  await page.getByLabel("Export PNG").click();
  expect((await download).suggestedFilename()).toBe("Mutuals.png");
  expect(
    await page
      .locator("header")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
  if (process.env.PREVIEW) await page.screenshot({ path: "build/small.png" });
});

test("search and navigate while a large network is laid out", async ({
  page,
}) => {
  const people = Array.from({ length: 10000 }, (_, i) => ({
    id: String(i),
    name: "Person " + i,
  }));
  const servers = Array.from({ length: 40 }, (_, i) => ({
    id: String(i),
    name: "Club " + i,
  }));
  const memberships = people.flatMap((p, i) => [
    [p.id, String(i % 40)],
    [p.id, String((i + 1) % 40)],
  ]);
  const data = { version: 1, people, servers, memberships, friendships: [] };
  await page.locator("input[type=file]").setInputFiles({
    name: "large.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(data)),
  });
  await expect(page.locator(".map-title")).toContainText("40 servers");
  await page.getByLabel("Search network").click();
  await page.locator("dialog input").fill("Person 9999");
  await page.keyboard.press("Enter");
  await expect(page.locator("h1")).toHaveText("Person 9999");
  await page.getByRole("button", { name: "Universe" }).click();
  await expect(page.locator(".universe canvas").first()).toBeAttached({
    timeout: 20000,
  });
});

test("desktop opens Discord results, switches to demo and reloads the selected folder", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const output = (server: string) =>
      JSON.stringify({
        [server]: {
          Alex: {
            is_friend: false,
            mutual_friends: ["Sam"],
            mutual_servers: ["Music"],
          },
        },
      });
    const results = ["{", output("Updated"), output("Other")];
    let folder = "output";
    Object.defineProperty(window, "pywebview", {
      value: {
        api: {
          initial_file: async () => output("Games"),
          list_snapshots: async () => [],
          discord_folder: async (choose: boolean) => {
            if (choose) folder = "custom";
            return folder;
          },
          discord_output: async () => results.shift(),
        },
      },
    });
  });
  await page.reload();
  const source = page.locator(".source");
  const panel = page.locator("aside");
  await expect(source).toHaveText("Discord output");
  await expect(page.getByLabel("Server", { exact: true })).toHaveValue(
    "s:Games",
  );
  await expect(
    page.getByRole("region", { name: "Friends", exact: true }),
  ).toContainText("None recorded");
  await expect(
    page.getByRole("region", { name: "Mutual friends" }),
  ).toContainText("Sam");
  await expect(
    page.getByRole("region", { name: "Mutual servers" }),
  ).toContainText("Music");
  await page.getByRole("button", { name: "Explore" }).click();
  await expect(panel).toContainText("Games & Music");
  await expect(panel).toContainText("Alex");
  await expect(page.locator(".map-title")).toContainText(
    "2 servers · 3 people",
  );
  await source.click();
  await page.getByText("Open latest").click();
  await expect(page.getByRole("alert")).toContainText("not valid JSON");
  await expect(panel).toContainText("Games & Music");
  await page.getByText("Open demo").click();
  await expect(source).toHaveText("Demo network");
  await source.click();
  await page.getByText("Open latest").click();
  await expect(page.getByLabel("Server", { exact: true })).toHaveValue(
    "s:Updated",
  );
  await page.getByRole("button", { name: "Explore" }).click();
  await expect(panel).toContainText("Music & Updated");
  await source.click();
  await page.getByText("Choose folder").click();
  await expect(page.getByLabel("Server", { exact: true })).toHaveValue(
    "s:Other",
  );
  await page.getByRole("button", { name: "Explore" }).click();
  await expect(panel).toContainText("Music & Other");
  await source.click();
  await expect(page.locator("dialog")).toContainText("custom/server_info.json");
});

test("browse, filter and open members from the three lists", async ({
  page,
}) => {
  await page.locator("nav").getByText("Members").click();
  const friends = page.getByRole("region", { name: "Friends", exact: true });
  await expect(friends).toContainText("Jules");
  if (process.env.PREVIEW) await page.screenshot({ path: "build/members.png" });
  await page.getByLabel("Filter members").fill("jule");
  await expect(friends).not.toContainText("Finn");
  await friends.getByRole("button", { name: /Jules/ }).click();
  await expect(page.locator("h1")).toHaveText("Jules");
  await page.keyboard.press("Escape");
  await page
    .getByLabel("Server", { exact: true })
    .selectOption({ label: "Photo Club" });
  await expect(friends).toContainText("Liv");
  await page.setViewportSize({ width: 860, height: 600 });
  await expect(page.getByLabel("Help")).toBeInViewport();
  expect(
    await page
      .locator("header")
      .evaluate((el) => el.scrollWidth <= el.clientWidth),
  ).toBe(true);
});

test("a network with viewerId opens the viewer's member lists", async ({
  page,
}) => {
  await page
    .locator("input[type=file]")
    .setInputFiles("examples/relationships.json");
  await expect(
    page.getByRole("region", { name: "Friends", exact: true }),
  ).toContainText("Sam");
  await expect(
    page.getByRole("region", { name: "Mutual friends" }),
  ).toContainText("Alex");
  await expect(
    page.getByRole("region", { name: "Mutual servers" }),
  ).toContainText("Music");
  await page
    .getByLabel("Server", { exact: true })
    .selectOption({ label: "Music" });
  await expect(
    page.getByRole("region", { name: "Mutual servers" }),
  ).toContainText("Games");
});

test("graph launcher starts in Explore for saved reports", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "pywebview", {
      value: {
        api: {
          initial_file: async () => JSON.stringify({ Guild: {} }),
          start_in_graph: async () => true,
        },
      },
    });
  });
  await page.reload();
  await expect(page.locator(".source")).toHaveText("Discord output");
  await expect(page.locator("h1")).toHaveText("Server map");
  await page.locator("nav").getByText("Members").click();
  await expect(page.getByLabel("Server", { exact: true })).toHaveValue(
    "s:Guild",
  );
});
