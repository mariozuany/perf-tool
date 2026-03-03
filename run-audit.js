#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

function parseArgs(argv) {
  const args = {
    urlsFile: "",
    urls: [],
    outDir: "",
    strategies: ["mobile", "desktop"],
    quiet: false,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--urls-file") args.urlsFile = argv[++i] || "";
    else if (token === "--urls") args.urls = (argv[++i] || "").split(",").map((v) => v.trim()).filter(Boolean);
    else if (token === "--out-dir") args.outDir = argv[++i] || "";
    else if (token === "--strategies") {
      args.strategies = (argv[++i] || "")
        .split(",")
        .map((v) => v.trim().toLowerCase())
        .filter((v) => v === "mobile" || v === "desktop");
    } else if (token === "--quiet") args.quiet = true;
  }

  return args;
}

function readUrls(args) {
  let urls = [...args.urls];
  if (args.urlsFile) {
    const raw = fs.readFileSync(args.urlsFile, "utf-8");
    const fileUrls = raw
      .split(/\r?\n/)
      .map((v) => v.trim())
      .filter((line) => line && !line.startsWith("#"));
    urls = urls.concat(fileUrls);
  }
  return [...new Set(urls)];
}

function slugifyUrl(url) {
  return url.replace(/^https?:\/\//, "").replace(/[^a-zA-Z0-9]+/g, "_");
}

function timestampId() {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
}

function runLighthouse(url, strategy, outputFile, quiet) {
  const baseArgs = [
    "lighthouse",
    url,
    "--output=json",
    `--output-path=${outputFile}`,
    "--only-categories=performance",
    "--chrome-flags=--headless=new --no-sandbox",
  ];

  if (strategy === "mobile") {
    baseArgs.push("--emulated-form-factor=mobile", "--throttling-method=simulate");
  } else {
    baseArgs.push("--preset=desktop", "--throttling-method=simulate");
  }

  if (quiet) baseArgs.push("--quiet");

  const result = spawnSync("npx", baseArgs, {
    stdio: "inherit",
    env: process.env,
  });

  return result.status === 0;
}

function ensureLighthouseAvailable() {
  const check = spawnSync("npx", ["lighthouse", "--version"], { stdio: "ignore", env: process.env });
  if (check.status !== 0) {
    console.error("Nao foi possivel executar `npx lighthouse --version`.");
    process.exit(1);
  }
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  const urls = readUrls(args);
  if (urls.length === 0) {
    console.error("Informe URLs com --urls-file ou --urls.");
    process.exit(1);
  }
  if (args.strategies.length === 0) {
    console.error("Nenhuma estrategia valida. Use mobile, desktop ou ambos.");
    process.exit(1);
  }

  ensureLighthouseAvailable();

  const outDir = args.outDir || path.resolve(process.cwd(), "perf-audit-tool", "outputs", timestampId());
  fs.mkdirSync(outDir, { recursive: true });

  const manifest = {
    generatedAt: new Date().toISOString(),
    outDir,
    strategies: args.strategies,
    urls,
    runs: [],
  };

  let success = 0;
  let failed = 0;

  for (const url of urls) {
    for (const strategy of args.strategies) {
      const slug = slugifyUrl(url);
      const outputFile = path.join(outDir, `audit_${strategy}_${slug}.json`);
      console.log(`[audit] ${strategy.toUpperCase()} ${url}`);
      const ok = runLighthouse(url, strategy, outputFile, args.quiet);
      manifest.runs.push({
        url,
        strategy,
        outputFile,
        status: ok ? "ok" : "failed",
      });
      if (ok) success += 1;
      else failed += 1;
    }
  }

  const manifestPath = path.join(outDir, "manifest.json");
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2));

  console.log("");
  console.log(`Auditorias concluidas. Sucesso: ${success} | Falhas: ${failed}`);
  console.log(`Manifest: ${manifestPath}`);
  console.log(`Proximo passo: node ${path.resolve(__dirname, "build-report.js")} --input-dir "${outDir}"`);
}

main();

