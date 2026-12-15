import { spawn } from "node:child_process";
const server = spawn(
  "npm",
  ["--prefix", "/work/web", "run", "dev", "--", "--host", "0.0.0.0"],
  { env: { ...process.env, VITE_MOCK: "1" }, stdio: "inherit" },
);
try {
  await new Promise((resolve, reject) => {
    const timer = setTimeout(resolve, 4000);
    server.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    server.once("exit", (code) => {
      clearTimeout(timer);
      reject(new Error(`Vite exited before capture (${code})`));
    });
  });
  await import("./capture.mjs");
} finally {
  server.kill("SIGTERM");
}
