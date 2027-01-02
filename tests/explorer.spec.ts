import { expect, test, type Page } from "@playwright/test";

const drawn = (page: Page) =>
  expect(page.locator('.graph[data-ready="true"] canvas')).toBeVisible({
    timeout: 20000,
  });
const tab = (page: Page, name: string) =>
  page.locator("nav").getByText(name, { exact: true }).click();
const fits = (page: Page) =>
  page
    .locator("header")
    .evaluate((header) => header.scrollWidth <= header.clientWidth);

async function find(page: Page, name: string) {
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByPlaceholder("Find a person or server…").fill(name);
  await page.keyboard.press("Enter");
}

test.beforeEach(async ({ page }) => {
  // Without this the graph turns slowly until someone touches it.
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await drawn(page);
});

test("select, compare, follow a path and go back", async ({ page }) => {
  const panel = page.locator("aside");
  await expect(panel).toHaveCount(0);
  await find(page, "Maya");
  await expect(panel.locator("h1")).toHaveText("Maya");
  await expect(panel).toContainText("Your friend");

  await panel.getByRole("button", { name: "Compare" }).click();
  await expect(panel).toContainText("to compare with Maya");
  await panel.getByRole("button", { name: "Search instead" }).click();
  await page.getByPlaceholder("Find a person or server…").fill("Tess");
  await page.keyboard.press("Enter");
  await expect(panel.locator("h1")).toHaveText("Maya and Tess");
  const steps = panel.locator(".steps");
  await expect(steps).toContainText("is in");
  // You know everyone, so a path through you would say nothing.
  await expect(steps).not.toContainText("You");
  await panel.getByLabel("Friends only").check();
  await expect(steps).toContainText("Tess");
  await expect(steps).not.toContainText("is in");

  await page.keyboard.press("Escape");
  await expect(panel).toContainText("to compare with Maya");
  await panel.getByRole("button", { name: "Close details" }).click();
  await expect(panel).toHaveCount(0);
});

test("select someone in the graph, and show one server", async ({ page }) => {
  const panel = page.locator("aside");
  // Names and pictures are drawn in one canvas, so look for someone to point at.
  const canvas = page.locator(".graph canvas");
  const box = (await canvas.boundingBox())!;
  const pointing = () =>
    canvas.evaluate((element) => element.style.cursor === "pointer");
  let clicked = 0;
  // Wherever the pointer says there is someone, a click must select them.
  for (let y = 0.3; y < 0.7; y += 0.08)
    for (let x = 0.3; x < 0.7; x += 0.04) {
      await page.mouse.move(box.x + box.width * x, box.y + box.height * y);
      if (!(await pointing())) continue;
      await page.mouse.down();
      await page.mouse.up();
      await expect(panel.locator("h1")).not.toBeEmpty({ timeout: 1000 });
      await page.getByLabel("Close details").click();
      clicked++;
      // Let it draw the whole graph again before pointing at the next place.
      await page.evaluate(
        () =>
          new Promise((done) =>
            requestAnimationFrame(() => requestAnimationFrame(done)),
          ),
      );
    }
  expect(clicked).toBeGreaterThan(5);
  await expect(page.locator(".stage-foot")).toContainText(
    "52 people in 6 servers",
  );
  await find(page, "Maya");
  await page.getByLabel("Server", { exact: true }).selectOption("Photo Club");
  await expect(panel).toHaveCount(0);
  await expect(page.locator(".stage-foot")).toContainText("17 people");
});

test("browse the list of people and the servers they share", async ({
  page,
}) => {
  await tab(page, "List");
  const row = (name: string | RegExp) => page.getByRole("row", { name });
  await expect(row(/Maya/).first()).toBeVisible();
  await page.getByRole("button", { name: /^Friends \d/ }).click();
  await expect(row(/^Noor Friend/)).toBeVisible();
  await expect(row(/^Jules/)).toHaveCount(0);
  await page.getByRole("button", { name: /^Everyone/ }).click();
  await page.getByLabel("Filter members").fill("jule");
  await expect(row(/^Jules/)).toBeVisible();
  await expect(page.locator("tbody tr")).toHaveCount(1);
  await page.getByLabel("Filter members").fill("");
  await page
    .locator("main")
    .getByLabel("Server", { exact: true })
    .selectOption("Design Lab");
  await expect(page.locator("tbody tr")).toHaveCount(12);

  await page.getByRole("button", { name: "Servers", exact: true }).click();
  await expect(row(/Game Night and Photo Club/)).toContainText("4");
  await page.getByRole("button", { name: /Game Night and Photo Club/ }).click();
  await expect(page.locator("aside h1")).toHaveText(
    "Game Night and Photo Club",
  );
  await expect(page.locator("aside")).toContainText("4 of 15 in Game Night");

  await page.setViewportSize({ width: 860, height: 600 });
  await expect(page.getByLabel("Help")).toBeInViewport();
  expect(await fits(page)).toBe(true);
});

test("import, save and restore a local snapshot, then delete it", async ({
  page,
}) => {
  const file = page.locator("input[type=file]");
  const source = page.locator(".source");
  const server = page.getByLabel("Server", { exact: true });
  await file.setInputFiles({
    name: "broken.json",
    mimeType: "application/json",
    buffer: Buffer.from("abc"),
  });
  await expect(page.getByRole("alert")).toContainText("not valid JSON");
  await file.setInputFiles("examples/network.json");
  await expect(source).toHaveText("network");
  await expect(server).toContainText("Board Games");
  await source.click();
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.locator(".snapshot")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await file.setInputFiles("examples/relationships.json");
  await expect(source).toHaveText("relationships");
  await source.click();
  await page.locator(".snapshot .row").click();
  await expect(server).toContainText("Board Games");
  await source.click();
  await page.getByText("Changes", { exact: true }).click();
  await expect(page.locator(".deltas")).toContainText("Friendships");
  await page.getByLabel("Delete network").click();
  await page.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(page.locator(".snapshot")).toHaveCount(0);
});

test("zoom, save a picture and change the theme", async ({ page }) => {
  await page.setViewportSize({ width: 860, height: 600 });
  await page.getByLabel("Zoom in").click();
  await page.getByLabel("Zoom out").click();
  await page.getByLabel("Fit view").click();
  const download = page.waitForEvent("download");
  await page.getByLabel("Save picture").click();
  expect((await download).suggestedFilename()).toBe("Mutuals.png");
  expect(await fits(page)).toBe(true);
  // It starts like the rest of the computer.
  await expect(page.locator(".app")).toHaveClass(/light/);
  await page.getByLabel("Dark theme").click();
  await expect(page.locator(".app")).not.toHaveClass(/light/);
  await page.emulateMedia({ colorScheme: "dark" });
  await page.reload();
  await expect(page.getByLabel("Light theme")).toBeVisible();
});

test("open the list when 3D graphics aren't available", async ({ page }) => {
  await page.addInitScript(() => {
    HTMLCanvasElement.prototype.getContext = () => null;
  });
  await page.reload();
  await expect(page.getByRole("alert")).toContainText("can't show the 3D");
  await expect(page.getByRole("row", { name: /Maya/ }).first()).toBeVisible();
  await expect(page.locator("nav").getByText("Graph")).toBeDisabled();
});

test("search a large network while it is laid out", async ({ page }) => {
  test.setTimeout(60000);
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
  await expect(page.locator(".stage-foot")).toContainText("10,000 people");
  await find(page, "Person 9999");
  await expect(page.locator("aside h1")).toHaveText("Person 9999");
  await drawn(page);
});

test("open saved results at launch, then another folder", async ({ page }) => {
  await page.addInitScript(() => {
    const body = (server: string) =>
      JSON.stringify({
        [server]: {
          Alex: {
            is_friend: false,
            mutual_friends: ["Sam"],
            mutual_servers: ["Music"],
          },
        },
      });
    const folders = [
      null,
      { name: "broken", body: "{" },
      { name: "other", body: body("Other") },
    ];
    const api = {
      collection_options: async () => ({ output: "output", demo: false }),
      initial_results: async () => ({ body: body("Games") }),
      list_snapshots: async () => [],
      open_folder: async () => folders.shift(),
    };
    Object.defineProperty(window, "pywebview", { value: { api } });
  });
  await page.reload();
  const source = page.locator(".source");
  const server = page.getByLabel("Server", { exact: true });
  await expect(source).toHaveText("Your results");
  await expect(server).toContainText("Games");
  await tab(page, "List");
  const alex = page.getByRole("row", { name: /^Alex/ });
  await expect(alex).toContainText("Sam");
  await expect(alex).toContainText("Music");
  await source.click();
  const choose = page.getByRole("button", { name: "Choose folder" });
  // Closing the folder window changes nothing.
  await choose.click();
  await expect(source).toHaveText("Your results");
  await choose.click();
  await expect(page.getByRole("alert")).toContainText("not valid JSON");
  await choose.click();
  await expect(source).toHaveText("other");
  await tab(page, "Graph");
  await expect(server).toContainText("Other");
});

test("a network with viewerId lists what you share", async ({ page }) => {
  await page
    .locator("input[type=file]")
    .setInputFiles("examples/relationships.json");
  await expect(page.locator(".source")).toHaveText("relationships");
  await tab(page, "List");
  await expect(page.getByRole("row", { name: /^Sam Friend/ })).toBeVisible();
  await expect(page.getByRole("row", { name: /^Alex/ })).toContainText("Sam");
});
