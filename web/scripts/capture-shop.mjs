import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const server = spawn("npm", ["run", "dev"], { cwd: "/work/web", stdio: "pipe" });
const browser = await chromium.launch({ headless: true });
const errors = [];
await mkdir("/work/web/shots", { recursive: true });
try {
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    setTimeout(resolve, 3500);
  });
  for (const state of ["open", "loading", "error", "empty", "booked", "waking", "stale", "taken", "singular"]) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, timezoneId: "Asia/Ho_Chi_Minh" });
      page.on("pageerror", (error) => errors.push(`${state}-${width}: ${error.message}`));
      await page.goto(`http://127.0.0.1:5173/shop-preview.html?state=${state}`, { waitUntil: "networkidle" });
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) errors.push(`${state}-${width}: horizontal overflow`);
      const smallControls = await page.locator(".room-option, .time-option, .shop-summary .button")
        .evaluateAll((nodes) => nodes.filter((node) => node.getBoundingClientRect().height < 44).length);
      if (width === 390 && smallControls) errors.push(`${state}-${width}: ${smallControls} small controls`);
      if (width === 390) {
        const selectedVisible = await page.locator(".room-option.is-selected").evaluateAll((nodes) =>
          nodes.every((node) => {
            const room = node.getBoundingClientRect();
            const list = node.parentElement.getBoundingClientRect();
            return room.left >= list.left - 1 && room.right <= list.right + 1;
          }));
        if (!selectedVisible) errors.push(`${state}-${width}: selected room clipped`);
      }
      await page.screenshot({ path: `/work/web/shots/shop-after-${state}-${width}.png` });
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
console.log(JSON.stringify({ screenshots: 18, errors }));
process.exit(errors.length ? 1 : 0);
