import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const server = spawn("npm", ["--prefix", "/work/web", "run", "dev"], {
  env: { ...process.env, VITE_MOCK: "1" }, stdio: "inherit",
});
let browser;
try {
  await mkdir("/work/web/shots", { recursive: true });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 4000);
    server.once("error", reject);
    server.once("exit", (code) => reject(new Error(`Vite exited before capture (${code})`)));
    server.once("error", () => clearTimeout(timer));
  });
  browser = await chromium.launch({ headless: true });
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    for (const state of ["data", "empty", "loading", "error"]) {
      await page.goto(`http://127.0.0.1:5173/stats-preview.html?state=${state}`);
      const target = state === "loading" ? ".stats-skeleton" :
        state === "error" ? ".stats-error" : ".stats-money";
      await page.locator(target).waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) throw new Error(`Horizontal overflow at ${width}px, ${state}`);
      const smallControl = await page.locator(".statistics-page button, .stats-judge")
        .evaluateAll((elements) => elements.some((element) => element.getBoundingClientRect().height < 44));
      if (smallControl) throw new Error(`Control below 44px at ${width}px, ${state}`);
      await page.screenshot({ path: `/work/web/shots/stats-after-${state}-${width}x${height}.png` });
      if (width === 390 && ["data", "error"].includes(state)) {
        await page.screenshot({ path: `/work/web/shots/stats-after-${state}-390x844-full.png`,
          fullPage: true });
      }
      console.log(`captured ${state} ${width}x${height}`);
    }
    await page.close();
  }
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
