/**
 * Browser smoke test of the assembled site. Not part of CI.
 *
 *   npm run site -- --no-cdn
 *   node site/tests/e2e/smoke.mjs        (run from the repository root)
 */
import assert from "node:assert/strict";
import { chromium } from "playwright";
import { blockOutside, serve } from "./serve.mjs";

const { server, url } = await serve(".build/assembled");
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  reducedMotion: "reduce",
});

await blockOutside(context, url);

const page = await context.newPage();
const errors = [];

page.on("pageerror", (error) => errors.push(error.message));

// Docs
await page.goto(`${url}/`);
assert.equal(await page.locator("h1").innerText(), "Quran JSON");
assert.deepEqual(
  await page
    .getByRole("navigation", { name: "More from datatins" })
    .getByRole("link")
    .evaluateAll((links) => links.map(({ href }) => href)),
  ["https://country.datatins.com/", "https://workset.datatins.com/", "https://datatins.com/"],
);
await page.getByRole("tab", { name: "Python" }).click();
assert.ok(await page.getByRole("tabpanel", { name: "Python" }).isVisible());
await page.locator("#translation-search").fill("indonesian");
assert.ok((await page.locator("[data-translation-row]:not([hidden])").count()) >= 1);

// The theme toggle writes the key that a page reads at start. This holds for one origin only:
// browser storage does not follow the redirect from the old address.
const toggle = page.locator("[data-theme-toggle]");
const savedTheme = () => page.evaluate(() => localStorage.getItem("quran-json:theme"));
const isDark = () => page.evaluate(() => document.documentElement.classList.contains("dark"));

assert.equal(await savedTheme(), null);
await toggle.click();
assert.equal(await savedTheme(), "light");
await toggle.click();
assert.equal(await savedTheme(), "dark");
await page.reload();
assert.ok(await isDark());
await toggle.click();
assert.equal(await savedTheme(), null);
assert.equal(await page.locator("html").getAttribute("data-theme"), "system");

// Reader: deep link
await page.goto(`${url}/app/#/2:255`);
await page.waitForSelector("#v255");
assert.match(await page.locator("h1").innerText(), /Al-Baqara/);

// Command palette jumps to a verse
await page.keyboard.press("Control+k");
await page.keyboard.type("36:1");
await page.keyboard.press("Enter");
await page.waitForSelector("#v1");
assert.match(page.url(), /#\/36:1$/);

// Switch script from the toolbar to Warsh
await page.getByRole("combobox", { name: "Script" }).click();
await page.getByRole("option", { name: "Warsh", exact: true }).click();
await page.waitForFunction(() => document.querySelector("#v1 .arabic")?.textContent?.length > 0);

// Per-ayah audio: a Hafs script requests an EveryAyah file
await page.getByRole("combobox", { name: "Script" }).click();
await page.getByRole("option", { name: "Uthmani", exact: true }).click();
const request = page.waitForRequest((req) => req.url().includes("everyayah.com"), {
  timeout: 15000,
});

await page.getByRole("button", { name: "Play 36:1", exact: true }).click();
const audioRequest = await request;

assert.match(audioRequest.url(), /\/036001\.mp3$/);
await page.getByRole("region", { name: "Audio player" }).waitFor();

// The states that need their own contrast check: placeholders, selected text, verses that are
// loading, disabled items, and the linked or playing verse.
const PALETTE = {
  light: { wash: "rgb(230, 231, 242)", brand: "rgb(46, 58, 140)" },
  dark: { wash: "rgb(36, 39, 74)", brand: "rgb(163, 171, 240)" },
};
const low = [];

/** WCAG contrast of an element's text, or of its `::placeholder` or `::selection`, as painted. */
function contrast(locator, pseudo) {
  return locator.evaluate((element, pseudo) => {
    const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
    const paint = (color) => {
      canvas.fillStyle = color;
      canvas.fillRect(0, 0, 1, 1);
    };
    const luminance = () => {
      const [red, green, blue] = [...canvas.getImageData(0, 0, 1, 1).data].map((byte) =>
        byte <= 10 ? byte / 255 / 12.92 : ((byte / 255 + 0.055) / 1.055) ** 2.4,
      );

      return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
    };
    const chain = [];

    for (let node = element; node; node = node.parentElement) {
      chain.unshift(getComputedStyle(node));
    }

    const style = getComputedStyle(element, pseudo);

    paint("#fff");
    chain.forEach((entry) => paint(entry.backgroundColor));

    if (pseudo) {
      paint(style.backgroundColor);
    }

    const background = luminance();

    canvas.globalAlpha = chain.reduce(
      (alpha, entry) => alpha * entry.opacity,
      pseudo ? Number(style.opacity) : 1,
    );
    paint(style.color);

    const [darker, lighter] = [background, luminance()].sort((a, b) => a - b);

    return (lighter + 0.05) / (darker + 0.05);
  }, pseudo);
}

async function readable(name, locator, pseudo) {
  const ratio = await contrast(locator, pseudo);

  if (ratio < 4.5) {
    low.push(`${name}: ${ratio.toFixed(2)}`);
  }
}

const css = (locator, property) =>
  locator.evaluate((element, name) => getComputedStyle(element)[name], property);

for (const [theme, colors] of Object.entries(PALETTE)) {
  // Each theme starts with the reader's default settings
  await page.evaluate((value) => {
    localStorage.clear();
    localStorage.setItem("quran-json:theme", value);
  }, theme);

  await page.goto(`${url}/`);
  await readable(
    `${theme} docs search placeholder`,
    page.locator("#translation-search"),
    "::placeholder",
  );

  await page.goto(`${url}/app/#/78:2`);
  await page.reload();
  await page.waitForSelector("#v40");
  await page.getByRole("button", { name: "Play 78:1", exact: true }).click();
  await page.getByRole("region", { name: "Audio player" }).waitFor();

  for (const [state, verse] of [
    ["playing", "#v1"],
    ["linked", "#v2"],
  ]) {
    const number = page.locator(`${verse} a`).first();

    assert.equal(await css(page.locator(verse), "backgroundColor"), colors.wash, state);
    assert.equal(await css(number, "color"), colors.brand, state);
    await readable(`${theme} ${state} verse number`, number);
    await readable(`${theme} ${state} verse translator`, page.locator(`${verse} p`).last());
  }

  assert.notEqual(await css(page.locator("#v3"), "backgroundColor"), colors.wash);
  await readable(`${theme} selected text`, page.locator("#v3 a").first(), "::selection");
  await readable(
    `${theme} surah filter placeholder`,
    page.getByRole("searchbox", { name: "Filter surahs" }),
    "::placeholder",
  );

  await page.keyboard.press("Control+k");
  await readable(
    `${theme} verse search placeholder`,
    page.getByPlaceholder("Surah number, name, meaning, or 2:255"),
    "::placeholder",
  );
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Translation", exact: true }).click();
  await readable(
    `${theme} translation search placeholder`,
    page.getByPlaceholder("Search language or translator"),
    "::placeholder",
  );
  await page.keyboard.press("Escape");

  // Hold the next translation back, so the old verses stay on screen as "loading"
  await page.route("**/translations/en-yusuf-ali/**", () => {});
  await page.goto(`${url}/app/#/78?t=en-yusuf-ali`);
  await page.getByText("Loading...").waitFor();
  await readable(`${theme} loading verse number`, page.locator("#v3 a").first());
  await page.unrouteAll({ behavior: "ignoreErrors" });

  await page.goto(`${url}/app/#/78?t=`);
  await page.reload();
  await page.getByRole("button", { name: "More actions for 78:1", exact: true }).click();
  await readable(
    `${theme} disabled menu item`,
    page.getByRole("menuitem", { name: "Copy translation" }),
  );
  await page.keyboard.press("Escape");

  await page.goto(`${url}/app/#/78?s=warsh`);
  await page.getByRole("button", { name: "Settings" }).click();
  await readable(
    `${theme} disabled select`,
    page.getByRole("combobox", { name: "Transliteration" }),
  );
  await page.keyboard.press("Escape");
}

assert.deepEqual(low, []);

// Phone: the tab bar covers neither the audio bar nor the last verse
await page.setViewportSize({ width: 390, height: 844 });
await page.goto(`${url}/app/#/78?s=uthmani`);
await page.reload();
await page.waitForSelector("#v40");

const player = page.getByRole("region", { name: "Audio player" });
const tabs = page.locator(".tab-bar");
const lastVerse = page.locator("#v40");
const toEnd = () =>
  page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: "instant" }));
const bottom = async (locator) => {
  const box = await locator.boundingBox();

  return box.y + box.height;
};

await toEnd();
assert.equal(await player.count(), 0);
assert.ok((await bottom(lastVerse)) <= (await tabs.boundingBox()).y, "the last verse is covered");

await page.getByRole("button", { name: "Play 78:1", exact: true }).click();
await player.waitFor();

// Mid-chapter the audio bar sticks to the bottom of the screen
await page.evaluate(() => window.scrollTo({ top: 0, behavior: "instant" }));
assert.ok(
  (await bottom(player)) <= (await tabs.boundingBox()).y,
  "the tab bar covers the audio bar",
);

await toEnd();
assert.ok((await bottom(lastVerse)) <= (await player.boundingBox()).y, "the last verse is covered");

assert.deepEqual(errors, []);
await browser.close();
server.close();
console.log("smoke ok");
