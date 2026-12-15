import { spawn } from "node:child_process";
import { chromium } from "playwright";

const server = spawn("npm", ["run", "dev"], { cwd: "/work/web", stdio: "ignore" });
await new Promise((resolve) => setTimeout(resolve, 3000));
const browser = await chromium.launch({ headless: true });
try {
  for (const route of ["judge", "shop"]) {
    for (const [width, zoom] of [[320, "100%"], [1440, "200%"]]) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      await page.goto(`http://127.0.0.1:5173/#/${route}`, { waitUntil: "domcontentloaded" });
      await page.getByRole("heading", { level: 1 }).waitFor();
      const result = await page.evaluate((scale) => {
        document.documentElement.style.zoom = scale;
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 1;
        const context = canvas.getContext("2d");
        function rgb(value) {
          context.fillStyle = value;
          context.fillRect(0, 0, 1, 1);
          return [...context.getImageData(0, 0, 1, 1).data].slice(0, 3);
        }
        function luminance(color) {
          const parts = color.map((channel) => {
            const c = channel / 255;
            return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
          });
          return parts[0] * 0.2126 + parts[1] * 0.7152 + parts[2] * 0.0722;
        }
        const style = getComputedStyle(document.documentElement);
        const token = (name) => rgb(style.getPropertyValue(name).trim());
        const ratio = (a, b) => {
          const light = Math.max(luminance(token(a)), luminance(token(b)));
          const dark = Math.min(luminance(token(a)), luminance(token(b)));
          return Number(((light + 0.05) / (dark + 0.05)).toFixed(2));
        };
        const buttons = [...document.querySelectorAll("button")].map((element) =>
          ({ name: element.textContent?.trim(), height: element.getBoundingClientRect().height,
            width: element.getBoundingClientRect().width }));
        const links = [...document.querySelectorAll("a")].map((element) =>
          ({ name: element.textContent?.trim().slice(0, 24), height: element.getBoundingClientRect().height,
            width: element.getBoundingClientRect().width }));
        const wide = [...document.querySelectorAll("body *")].filter((element) =>
          !element.closest(".flow-diagram") &&
          element.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map((element) => ({
            tag: element.tagName, className: element.className,
            right: Math.round(element.getBoundingClientRect().right),
            text: element.textContent?.trim().slice(0, 40),
          }));
        return { overflow: document.documentElement.scrollWidth > innerWidth,
          scrollWidth: document.documentElement.scrollWidth, innerWidth,
          buttonsBelow44: buttons.filter((button) => button.width > 10 && button.height < 44),
          linksBelow44: links.filter((link) => link.width > 10 && link.height < 44),
          contrast: { text: ratio("--text", "--canvas"), muted: ratio("--text-muted", "--surface"),
            link: ratio("--link", "--canvas"), action: ratio("--on-brand", "--brand") }, wide };
      }, zoom);
      process.stdout.write(`${route} width=${width} zoom=${zoom} ${JSON.stringify(result)}\n`);
      await page.close();
    }
  }
} finally {
  await browser.close();
  server.kill("SIGTERM");
}
