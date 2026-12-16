import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const modes = ["funded", "dialog", "pending", "refunded", "expired",
  "wrong-wallet", "disconnected", "stale"];
const server = spawn("npm", ["run", "dev"], {
  cwd: "/work/web", env: { ...process.env, VITE_MOCK: "1" }, stdio: "inherit",
});
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
let browser;
const errors = [];
try {
  await delay(4000);
  browser = await chromium.launch({ headless: true });
  await mkdir("/work/web/shots", { recursive: true });
  for (const mode of modes) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      page.on("pageerror", (error) => errors.push(`${mode}-${width}: ${error.message}`));
      await page.goto(`http://127.0.0.1:5173/#/__states/manage-${mode}`,
        { waitUntil: "networkidle" });
      await page.getByRole("heading", { name: "Manage your booking" }).waitFor();
      if (mode === "dialog") await page.getByRole("button",
        { name: "Cancel & refund 5 sUSD" }).click();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) errors.push(`${mode}-${width}: horizontal overflow`);
      await page.screenshot({ path: `/work/web/shots/manage-after-${mode}-${width}.png` });
      await page.screenshot({ path: `/work/web/shots/manage-after-${mode}-${width}-full.png`,
        fullPage: true });
      await page.close();
    }
  }
  console.log(JSON.stringify({ screenshots: modes.length * 4, errors }));
  if (errors.length) process.exitCode = 1;
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
