import { spawn } from "node:child_process";
import { chromium } from "playwright";

const round = process.argv[2] ?? "r1";
const server = spawn("npm", ["run", "dev"], { cwd: "/work/web", stdio: "ignore" });
await new Promise((resolve) => setTimeout(resolve, 3000));
const browser = await chromium.launch({ headless: true });
try {
  for (const route of process.argv[3] ? [process.argv[3]] : ["judge", "shop"]) {
    const sizes = process.argv[4] === "mobile" ? [[390, 844]] :
      process.argv[3] ? [[1440, 900]] : [[1440, 900], [390, 844]];
    for (const [width, height] of sizes) {
      const page = await browser.newPage({ viewport: { width, height } });
      await page.goto(`http://127.0.0.1:5173/#/${route}`, { waitUntil: "domcontentloaded" });
      if (process.argv[3] === "judge") {
        await page.getByRole("button", { name: "Re-read from chain" }).click();
        await page.getByText("Current chain read complete.").waitFor({ timeout: 45000 });
      } else if (route === "shop") {
        await page.waitForFunction(() => {
          const message = document.querySelector('[role="status"]')?.textContent ?? "";
          return message.includes("Synced to block") || message.includes("unavailable");
        }, undefined, { timeout: 90000 }).catch(() => undefined);
      } else {
        await page.waitForTimeout(3000);
      }
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      const status = await page.getByRole("status").allTextContents();
      const results = route === "judge" ? await page.locator(".attempt-list li").allTextContents() : [];
      const controls = route === "judge" && process.argv[3] ?
        await page.locator(".boundary-grid .card").evaluateAll((nodes) => nodes.map((node) => ({
          action: node.querySelector("h3")?.textContent,
          status: [...node.querySelectorAll("dt")].find((item) =>
            item.textContent === "Current evidence")?.nextElementSibling?.textContent,
        }))) : [];
      const path = `/work/web/shots/${round}-${route}-${width}.png`;
      await page.screenshot({ path, fullPage: false });
      process.stdout.write(`${path} overflow=${overflow} status=${status.join(" | ")}\n`);
      if (results.length) process.stdout.write(`re-read: ${results.join(" | ")}\n`);
      if (controls.length) process.stdout.write(`boundary: ${JSON.stringify(controls)}\n`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
