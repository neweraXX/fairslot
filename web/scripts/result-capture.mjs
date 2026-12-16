import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const server = spawn("npm", ["run", "dev"], {
  cwd: "/work/web",
  env: { ...process.env, VITE_MOCK: "1" },
  stdio: "ignore",
});
const base = "http://127.0.0.1:5173/";

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt++) {
    if (server.exitCode !== null) throw new Error(`Vite exited (${server.exitCode})`);
    try { if ((await fetch(base)).ok) return; } catch { /* Wait for startup. */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("Vite did not start");
}

let browser;
try {
  await waitForServer();
  browser = await chromium.launch({ headless: true });
  await mkdir("/work/web/shots", { recursive: true });
  for (const [state, name] of [
    ["confirmed", "full"],
    ["result-missing-evidence", "missing"],
    ["result-attribution-unknown", "unknown"],
  ]) {
    for (const [width, height] of [[1440, 900], [390, 844]]) {
      const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: 1 });
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.goto(`${base}#/__states/${state}`, { waitUntil: "networkidle" });
      await page.addStyleTag({ content: ".state-selector { display: none; }" });
      await page.locator(".result-card").evaluate((element) => element.scrollIntoView());
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow || errors.length) throw new Error(`${state} ${width}: overflow=${overflow}, errors=${errors}`);
      await page.screenshot({ path: `/work/web/shots/result-after-${name}-${width}.png` });
      console.log(`result-after-${name}-${width}.png: captured, no horizontal overflow`);
      await page.close();
    }
  }
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
