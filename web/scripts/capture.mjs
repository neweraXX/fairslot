import { chromium } from "playwright";
import { mkdir } from "node:fs/promises";
const browser = await chromium.launch({ headless: true });
const errors = [];
let computedStyles = null;
const base = "http://127.0.0.1:5173/";
await mkdir(new URL("../shots/", import.meta.url), { recursive: true });
async function pageAt(width, height) {
  const page = await browser.newPage({ viewport: { width, height } });
  page.on("pageerror", (error) => errors.push(error.stack ?? error.message));
  page.on("console", (message) => {
    if (message.type() === "error") errors.push(message.text());
  });
  await page.goto(base, { waitUntil: "networkidle" });
  return page;
}
async function snapBoth(name, setup) {
  for (const [width, height, size] of [
    [1440, 900, "1440"],
    [390, 844, "390"],
  ]) {
    const page = await pageAt(width, height);
    page.on("dialog", (dialog) => dialog.accept());
    if (setup) await setup(page);
    await page.evaluate(() => window.scrollTo(0, 0));
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    );
    if (overflow) errors.push(`${name}-${size}: horizontal overflow`);
    if (name === "A" && size === "1440")
      computedStyles = await page.evaluate(() => ({
        brand: getComputedStyle(document.documentElement)
          .getPropertyValue("--brand")
          .trim(),
        canvas: getComputedStyle(document.documentElement)
          .getPropertyValue("--canvas")
          .trim(),
        body: getComputedStyle(document.body).backgroundColor,
      }));
    await page.screenshot({
      path: new URL(`../shots/r4-${name}-${size}.png`, import.meta.url)
        .pathname,
    });
    await page.close();
  }
}
await snapBoth("A", async () => {});
await snapBoth("B", async (page) => {
  await page
    .getByRole("button", { name: /Reserve, 5 sUSD deposit/ })
    .first()
    .click();
});
await snapBoth("C", async (page) => {
  await page
    .getByRole("button", { name: /Reserve, 5 sUSD deposit/ })
    .first()
    .click();
  await page.getByRole("button", { name: /Try instantly/ }).click();
});
await snapBoth("D", async (page) => {
  await page
    .getByRole("button", { name: /Reserve, 5 sUSD deposit/ })
    .first()
    .click();
  await page.getByRole("button", { name: /Try instantly/ }).click();
  await page.getByRole("button", { name: "Run booking" }).click();
  await page
    .getByRole("heading", { name: "Mock chain booking confirmed" })
    .waitFor();
});
await snapBoth("E", async (page) => {
  await page
    .getByRole("button", { name: /Reserve, 5 sUSD deposit/ })
    .first()
    .click();
  await page.getByRole("button", { name: /Try instantly/ }).click();
  await page.getByRole("button", { name: "Run booking" }).click();
  await page
    .getByRole("heading", { name: "Mock chain booking confirmed" })
    .waitFor();
  await page.getByRole("button", { name: "Manage booking" }).click();
  await page.getByRole("heading", { name: "Manage your booking" }).waitFor();
  await page.getByRole("button", { name: /Cancel & refund/ }).click();
  await page.getByRole("heading", { name: "Cancellation receipt" }).waitFor();
});
for (const [name, state] of [
  ["A-loading", "A-loading"],
  ["A-empty", "A-empty"],
  ["A-relay-error", "A-relay-error"],
]) {
  await snapBoth(name, async (page) => {
    await page.goto(`${base}#/__states/${state}`, { waitUntil: "networkidle" });
  });
}
for (const [name, state] of [
  ["4001", "4001"],
  ["SPONSOR_DECLINED", "SPONSOR_DECLINED"],
  ["TIMEOUT", "TIMEOUT"],
  ["slot-taken", "slot-taken"],
  ["offer-expired", "offer-expired"],
]) {
  await snapBoth(name, async (page) => {
    await page.goto(`${base}#/__states/${state}`, { waitUntil: "networkidle" });
  });
}
const narrow = await pageAt(320, 700);
for (const path of ["", "#/reserve"]) {
  if (path) await narrow.goto(`${base}${path}`, { waitUntil: "networkidle" });
  if (
    await narrow.evaluate(
      () => document.documentElement.scrollWidth > innerWidth,
    )
  )
    errors.push(`320px ${path || "home"}: horizontal overflow`);
}
await narrow.close();
console.log(
  JSON.stringify(
    {
      errors,
      views: 26,
      computedStyles,
      breakpointCheck: "320px home and confirmation",
    },
    null,
    2,
  ),
);
await browser.close();
if (errors.length) process.exitCode = 1;
