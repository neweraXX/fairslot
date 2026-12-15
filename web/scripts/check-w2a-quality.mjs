import { readFileSync } from "node:fs";
import ts from "typescript";

const files = [
  "web/W2A_A11Y.md", "web/index.html", "web/public/attempts.json",
  "web/scripts/audit-w2a.mjs", "web/scripts/capture-w2a.mjs",
  "web/scripts/check-w2a-quality.mjs",
  "web/scripts/generate-attempts.mjs", "web/src/config.ts", "web/src/lib/attempts.ts",
  "web/src/lib/chain.ts", "web/src/lib/flows/cancel.ts",
  "web/src/lib/flows/errors.ts", "web/src/lib/flows/errors.test.ts",
  "web/src/lib/judgeData.test.ts",
  "web/src/lib/shopStats.ts", "web/src/lib/shopStats.test.ts",
  "web/src/screens/AppRoutes.tsx", "web/src/screens/AttemptList.tsx",
  "web/src/screens/BoundaryCards.tsx", "web/src/screens/FlowDiagram.tsx",
  "web/src/screens/JudgeSections.tsx", "web/src/screens/JudgeView.tsx",
  "web/src/screens/JudgeView.test.tsx", "web/src/screens/Shop.tsx",
  "web/src/screens/ShopMain.tsx", "web/src/screens/ShopStatistics.tsx",
  "web/src/screens/ShopStatistics.test.tsx", "web/src/screens/StatsCards.tsx", "web/src/style.css",
  "web/src/styles/base.css", "web/src/styles/evidence.css",
];
let longestFile = { path: "", lines: 0 };
let longestLine = { path: "", line: 0, chars: 0 };
let longestFunction = { path: "", name: "", lines: 0 };
const functionViolations = [];
const lineViolations = [];
for (const path of files) {
  const source = readFileSync(`/work/${path}`, "utf8");
  const lines = source.trimEnd().split("\n");
  if (lines.length > longestFile.lines) longestFile = { path, lines: lines.length };
  lines.forEach((line, index) => {
    if (line.length > longestLine.chars) longestLine = { path, line: index + 1, chars: line.length };
    if (line.length > 120) lineViolations.push({ path, line: index + 1, chars: line.length });
  });
  if (!/\.(tsx?|mjs)$/.test(path)) continue;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true,
    path.endsWith("tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.JS);
  function visit(node) {
    if (ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) ||
      ts.isArrowFunction(node) || ts.isFunctionExpression(node)) {
      const start = file.getLineAndCharacterOfPosition(node.getStart(file)).line;
      const end = file.getLineAndCharacterOfPosition(node.getEnd()).line;
      const count = end - start + 1;
      const name = node.name?.getText(file) ?? "anonymous";
      if (count > longestFunction.lines) longestFunction = { path, name, lines: count };
      if (count > 60) functionViolations.push({ path, name, lines: count });
    }
    ts.forEachChild(node, visit);
  }
  visit(file);
}
process.stdout.write(JSON.stringify({ files: files.length, longestFile, longestFunction, longestLine,
  functionViolations, lineViolations }, null, 2));
process.stdout.write("\n");
if (longestFile.lines > 250 || functionViolations.length || lineViolations.length) process.exitCode = 1;
