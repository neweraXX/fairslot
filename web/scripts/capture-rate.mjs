import { spawn } from "node:child_process";
import { mkdir } from "node:fs/promises";
import { chromium } from "playwright";

const server = spawn("npm", ["run", "dev"], {
  cwd: new URL("../", import.meta.url), env: { ...process.env, VITE_MOCK: "1" }, stdio: "inherit",
});
const errors = [];
let browser;
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 4000);
    server.once("error", (error) => { clearTimeout(timer); reject(error); });
    server.once("exit", (code) => { clearTimeout(timer); reject(new Error(`Vite exited: ${code}`)); });
  });
  browser = await chromium.launch({ headless: true });
  await mkdir(new URL("../shots/", import.meta.url), { recursive: true });
  for (const mode of ["early", "empty", "selected", "sending", "success", "rated", "error"]) {
    for (const [width, height, size] of [[1440, 900, "1440"], [390, 844, "390"]]) {
      const page = await browser.newPage({ viewport: { width, height } });
      page.on("pageerror", (error) => errors.push(`${mode}-${size}: ${error.message}`));
      await page.goto(`http://127.0.0.1:5173/#/__states/manage-rate-after-${mode}`);
      const panel = page.getByRole("region", { name: "Rating" });
      await panel.waitFor();
      await panel.scrollIntoViewIfNeeded();
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth);
      if (overflow) errors.push(`${mode}-${size}: horizontal overflow`);
      await page.screenshot({ path: new URL(`../shots/rate-after-${mode}-${size}.png`, import.meta.url).pathname });
      await page.close();
    }
  }
  console.log(JSON.stringify({ screenshots: 14, errors }));
} finally {
  await browser?.close();
  server.kill("SIGTERM");
}
if (errors.length) process.exitCode = 1;
