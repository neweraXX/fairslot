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
  for (const state of ["unselected", "selected", "connecting", "rejected", "no-browser"]) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, timezoneId: "Asia/Ho_Chi_Minh" });
      page.on("pageerror", (error) => errors.push(`${state}-${width}: ${error.message}`));
      await page.goto(`http://127.0.0.1:5173/wallet-preview.html?state=${state}`, { waitUntil: "networkidle" });
      if (["selected", "connecting", "rejected"].includes(state)) {
        await page.getByRole("radio", { name: /MetaMask/ }).click();
      }
      if (["connecting", "rejected"].includes(state)) {
        await page.getByRole("button", { name: "Continue" }).click();
      }
      if (state === "rejected") await page.getByRole("alert").waitFor();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) errors.push(`${state}-${width}: horizontal overflow`);
      const smallControls = await page.locator(".wallet-option, .wallet-actions .button, .wallet-close")
        .evaluateAll((nodes) => nodes.filter((node) => node.getBoundingClientRect().height < 44).length);
      if (smallControls) errors.push(`${state}-${width}: ${smallControls} controls below 44px`);
      await page.screenshot({ path: `/work/web/shots/wallet-after-${state}-${width}.png` });
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
console.log(JSON.stringify({ screenshots: 10, errors }));
process.exit(errors.length ? 1 : 0);
