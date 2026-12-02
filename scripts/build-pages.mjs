// Makes docs/index.html (the GitHub Pages copy) from prototype/index.html. Run: node scripts/build-pages.mjs
import { readFileSync, writeFileSync } from "node:fs";
const body = readFileSync(new URL("../prototype/index.html", import.meta.url), "utf8");
const page = `<!doctype html>
<html lang="en-AU">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<style>:root { padding-top: env(safe-area-inset-top, 0px); padding-bottom: env(safe-area-inset-bottom, 0px); } [hidden] { display: none !important; }</style>
</head>
<body>
${body}
</body>
</html>
`;
writeFileSync(new URL("../docs/index.html", import.meta.url), page);
console.log("docs/index.html written");
