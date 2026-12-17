import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const base = "http://127.0.0.1:5173/";
const server = spawn("npm", ["run", "dev"], {
  cwd: "/work/web", env: { ...process.env, VITE_MOCK: "1" }, stdio: "ignore",
});
const cases = [
  ["booking-steps", "#/__states/booking-steps"],
  ["booking-steps-failed", "#/__states/booking-steps-failed"],
  ["booking-steps-unknown", "#/__states/booking-steps-unknown"],
  ["result-confirmed", "#/__states/confirmed"],
  ["result-pending", "#/__states/result-pending"],
  ["result-unknown", "#/__states/result-unknown"],
  ["result-failed", "#/__states/result-failed"],
  ["manage-funded", "#/__states/manage-funded"],
  ["manage-dialog", "#/__states/manage-dialog"],
  ["manage-cancelling", "#/__states/manage-pending"],
  ["manage-refunded", "#/__states/manage-refunded"],
  ["rating-idle", "#/__states/manage-rate-after-selected"],
  ["rating-pending", "#/__states/manage-rate-after-sending"],
  ["rating-confirmed", "#/__states/manage-rate-after-success"],
  ["judge", "#/judge"],
  ["statistics", "stats-preview.html?state=data"],
  ["wallet", "wallet-preview.html?state=selected"],
];

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt++) {
    try { if ((await fetch(base)).ok) return; } catch { /* Starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Vite did not start");
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({ headless: true });
  await mkdir("/work/web/shots", { recursive: true });
  for (const [width, height] of [[1440, 900], [390, 844]]) {
    const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    for (const [name, path] of cases) {
      await page.goto(base + path, { waitUntil: "networkidle" });
      if (name === "manage-dialog") {
        await page.getByRole("button", { name: "Cancel & refund 5 sUSD" }).click();
      }
      if (name === "wallet") await page.getByRole("radio", { name: /MetaMask/ }).click();
      if (path.startsWith("#/__states")) {
        await page.addStyleTag({ content: ".state-selector { display: none; }" });
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow || errors.length) throw new Error(`${name}-${width}: overflow=${overflow}; errors=${errors}`);
      await page.screenshot({ path: `/work/web/shots/skin-s2-${name}-${width}.png`, fullPage: true });
      console.log(`skin-s2-${name}-${width}.png`);
    }
    await page.goto(base, { waitUntil: "networkidle" });
    await page.locator(".time-option:not([disabled])").first().click();
    await page.getByRole("button", { name: "Reserve", exact: true }).click();
    await page.getByRole("radio", { name: /Try instantly/ }).click();
    await page.getByRole("button", { name: "Continue", exact: true }).click();
    await page.locator(".confirm-checks li").first().waitFor();
    if (await page.locator(".confirm-checks li").count() !== 4) {
      throw new Error(`confirm-${width}: expected four offer checks`);
    }
    await page.screenshot({ path: `/work/web/shots/skin-s2-confirm-${width}.png`, fullPage: true });
    console.log(`skin-s2-confirm-${width}.png`);
    await page.close();
  }
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
