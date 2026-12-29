/**
 * Takes the pictures that hang in the room, with the Chrome installed on this
 * machine: live captures of the projects, and the drawn sheets in scripts/art.
 *
 *   npm run capture              everything
 *   npm run capture -- mewmoji   only the names given
 */
import { chromium } from "playwright-core";
import sharp from "sharp";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";

const root = path.dirname(fileURLToPath(import.meta.url));
const out = path.join(root, "..", "public", "images");
const only = process.argv.slice(2);
const wanted = (name) => !only.length || only.includes(name);

const SITES = ["cozydesk", "color-palette-generator", "mewmoji", "readme-studio", "nu-cse-notes-store"];
// name: [width, height, long side of the large file, long side of the small file]
const SHEETS = {
  "moonmew-desktop": [1440, 900, 1440, 960],
  "moonmew-phone": [390, 844, 1688, 844],
  semester: [900, 1275, 1440, 960],
  "about-c": [1440, 900, 1440, 960],
};

const browser = await chromium.launch({ channel: "chrome" });

async function save(png, name, large, small) {
  for (const [suffix, size] of [["", large], ["-small", small]]) {
    await sharp(png)
      .resize({ width: size, height: size, fit: "inside" })
      .webp({ quality: 82 })
      .toFile(path.join(out, `${name}${suffix}.webp`));
  }
  console.log("saved", name);
}

const jobs = [];

for (const site of SITES.filter(wanted)) {
  for (const [kind, width, height, large, small] of [
    ["desktop", 1440, 900, 1440, 960],
    ["phone", 390, 844, 1688, 844],
  ]) {
    jobs.push(async () => {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2, isMobile: kind === "phone" });
      await page.goto(`https://taimiyatahsin.github.io/${site}/`, { waitUntil: "networkidle" });
      await page.waitForTimeout(2000);
      await save(await page.screenshot(), `${site}-${kind}`, large, small);
      await page.close();
    });
  }
}

for (const [name, [width, height, large, small]] of Object.entries(SHEETS)) {
  if (!wanted(name)) continue;
  jobs.push(async () => {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 2 });
    await page.goto(pathToFileURL(path.join(root, "art", `${name}.html`)).href);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    await save(await page.screenshot(), name, large, small);
    await page.close();
  });
}

// Four pages at a time: quick, without crowding the machine.
await Promise.all(
  Array.from({ length: 4 }, async () => {
    for (let job; (job = jobs.shift()); ) await job();
  })
);

await browser.close();
