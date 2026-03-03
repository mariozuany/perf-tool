#!/usr/bin/env node

const fs = require("node:fs");
const path = require("node:path");

function parseArgs(argv) {
  const args = {
    inputDir: "",
    outputDir: "",
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === "--input-dir") args.inputDir = argv[++i] || "";
    else if (token === "--output-dir") args.outputDir = argv[++i] || "";
  }
  return args;
}

function listAuditJsonFiles(dir) {
  return fs
    .readdirSync(dir)
    .filter((name) => name.endsWith(".json") && name.startsWith("audit_"))
    .map((name) => path.join(dir, name))
    .sort();
}

function deriveStrategy(fileName, report) {
  if (fileName.includes("audit_mobile_")) return "mobile";
  if (fileName.includes("audit_desktop_")) return "desktop";
  return report?.configSettings?.formFactor || "unknown";
}

function readJson(filePath) {
  return JSON.parse(fs.readFileSync(filePath, "utf-8"));
}

function metric(report, key) {
  return report?.audits?.[key]?.numericValue ?? null;
}

function extractOpportunities(report, maxItems = 10) {
  const audits = report?.audits || {};
  const opportunities = [];
  for (const [id, value] of Object.entries(audits)) {
    if (value?.details?.type === "opportunity") {
      opportunities.push({
        id,
        title: value.title || id,
        savings_ms: value.details.overallSavingsMs || 0,
        savings_bytes: value.details.overallSavingsBytes || 0,
      });
    }
  }
  opportunities.sort(
    (a, b) => b.savings_ms - a.savings_ms || b.savings_bytes - a.savings_bytes,
  );
  return opportunities.slice(0, maxItems);
}

function extractLargestRequests(report, maxItems = 10) {
  const items = report?.audits?.["network-requests"]?.details?.items || [];
  const rows = items.map((it) => ({
    url: it.url,
    resource_type: it.resourceType,
    transfer_size: it.transferSize || 0,
  }));
  rows.sort((a, b) => b.transfer_size - a.transfer_size);
  return rows.slice(0, maxItems);
}

function bytesToMB(bytes) {
  if (bytes == null) return null;
  return bytes / (1024 * 1024);
}

function safeNumber(n) {
  return typeof n === "number" && Number.isFinite(n) ? n : null;
}

function buildSlimRecord(filePath, report) {
  const file = path.basename(filePath);
  const strategy = deriveStrategy(file, report);
  const score = safeNumber(
    (report?.categories?.performance?.score ?? null) * 100,
  );
  const totalBytes = metric(report, "total-byte-weight");

  const clsInsightRows =
    report?.audits?.["cls-culprits-insight"]?.details?.items?.[0]?.items || [];
  const clsTopElements = clsInsightRows
    .filter((row) => row?.node?.type === "node")
    .map((row) => ({
      snippet: row.node.snippet || null,
      score: safeNumber(row.score),
      cause: row?.subItems?.items?.[0]?.cause || null,
    }))
    .sort((a, b) => (b.score || 0) - (a.score || 0))
    .slice(0, 5);

  return {
    file,
    strategy,
    requestedUrl: report?.requestedUrl || null,
    finalUrl: report?.finalUrl || null,
    fetchTime: report?.fetchTime || null,
    lighthouseVersion: report?.lighthouseVersion || null,
    performanceScore: score,
    metrics: {
      fcp_ms: metric(report, "first-contentful-paint"),
      lcp_ms: metric(report, "largest-contentful-paint"),
      inp_ms: metric(report, "interaction-to-next-paint"),
      speed_index_ms: metric(report, "speed-index"),
      tbt_ms: metric(report, "total-blocking-time"),
      cls: metric(report, "cumulative-layout-shift"),
      tti_ms: metric(report, "interactive"),
    },
    diagnostics: {
      total_byte_weight: totalBytes,
      total_mb: bytesToMB(totalBytes),
      network_requests: (
        report?.audits?.["network-requests"]?.details?.items || []
      ).length,
      mainthread_work_ms: metric(report, "mainthread-work-breakdown"),
      server_response_time_ms: metric(report, "server-response-time"),
      bootup_time_ms: metric(report, "bootup-time"),
    },
    opportunities: extractOpportunities(report),
    largest_requests: extractLargestRequests(report),
    insights: {
      lcp_element:
        report?.audits?.["lcp-breakdown-insight"]?.details?.items?.[1]
          ?.snippet || null,
      lcp_subparts:
        report?.audits?.["lcp-breakdown-insight"]?.details?.items?.[0]?.items ||
        [],
      cls_total: metric(report, "cumulative-layout-shift"),
      cls_top_elements: clsTopElements,
    },
  };
}

function avg(values) {
  const nums = values.filter(
    (v) => typeof v === "number" && Number.isFinite(v),
  );
  if (nums.length === 0) return null;
  return nums.reduce((a, b) => a + b, 0) / nums.length;
}

function aggregateSummary(records) {
  const byStrategy = {};
  for (const rec of records) {
    if (!byStrategy[rec.strategy]) byStrategy[rec.strategy] = [];
    byStrategy[rec.strategy].push(rec);
  }
  const strategySummary = Object.entries(byStrategy).map(
    ([strategy, rows]) => ({
      strategy,
      reports: rows.length,
      avg_score: avg(rows.map((r) => r.performanceScore)),
      avg_lcp_ms: avg(rows.map((r) => r.metrics.lcp_ms)),
      avg_cls: avg(rows.map((r) => r.metrics.cls)),
      avg_tbt_ms: avg(rows.map((r) => r.metrics.tbt_ms)),
    }),
  );

  return {
    totalReports: records.length,
    strategySummary,
    worstByScore: [...records]
      .filter((r) => typeof r.performanceScore === "number")
      .sort((a, b) => a.performanceScore - b.performanceScore)
      .slice(0, 10)
      .map((r) => ({
        url: r.finalUrl,
        strategy: r.strategy,
        score: r.performanceScore,
        lcp_ms: r.metrics.lcp_ms,
        cls: r.metrics.cls,
        total_mb: r.diagnostics.total_mb,
      })),
  };
}

function fmtMs(v) {
  if (v == null) return "-";
  return `${(v / 1000).toFixed(2)} s`;
}

function fmtNum(v, digits = 2) {
  if (v == null) return "-";
  return Number(v).toFixed(digits);
}

function fmtMB(v) {
  if (v == null) return "-";
  return `${Number(v).toFixed(2)} MB`;
}

function createDashboardHtml(payload) {
  const dataJson = JSON.stringify(payload);
  return `<!doctype html>
<html lang="pt-BR">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <title>Performance Audit Dashboard</title>
  <style>
    :root {
      --bg: #f5f7f8;
      --card: #ffffff;
      --ink: #122025;
      --muted: #526068;
      --line: #dbe2e5;
      --accent: #006d77;
      --bad: #b42318;
      --warn: #b54708;
      --good: #027a48;
    }
    * { box-sizing: border-box; }
    body {
      margin: 0;
      font-family: "IBM Plex Sans", "Segoe UI", sans-serif;
      color: var(--ink);
      background: linear-gradient(180deg, #f6f8f9 0%, #eef2f4 100%);
    }
    .wrap {
      max-width: 1200px;
      margin: 0 auto;
      padding: 24px;
    }
    h1 { margin: 0 0 8px; font-size: 30px; }
    .sub { color: var(--muted); margin-bottom: 20px; }
    .cards {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(190px, 1fr));
      gap: 12px;
      margin-bottom: 20px;
    }
    .card {
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 14px;
    }
    .card h3 { margin: 0; font-size: 13px; color: var(--muted); }
    .value { margin-top: 8px; font-size: 24px; font-weight: 700; }
    .section {
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 14px;
      margin-bottom: 12px;
      overflow-x: auto;
    }
    .section h2 { margin: 0 0 12px; font-size: 18px; }
    table {
      width: 100%;
      border-collapse: collapse;
      font-size: 13px;
    }
    th, td {
      text-align: left;
      border-bottom: 1px solid var(--line);
      padding: 8px 6px;
      vertical-align: top;
    }
    th { font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.02em; }
    .score {
      font-weight: 700;
      border-radius: 999px;
      padding: 2px 8px;
      display: inline-block;
      min-width: 46px;
      text-align: center;
    }
    .score.bad { background: #fee4e2; color: var(--bad); }
    .score.warn { background: #ffefdc; color: var(--warn); }
    .score.good { background: #dcfae6; color: var(--good); }
    .tiny { font-size: 12px; color: var(--muted); }
    .url { max-width: 380px; word-break: break-word; }
    .charts {
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(280px, 1fr));
      gap: 10px;
    }
    .chart {
      border: 1px solid var(--line);
      border-radius: 10px;
      padding: 10px;
      background: #fbfcfd;
    }
    .chart h3 {
      margin: 0 0 8px;
      font-size: 14px;
    }
    .bar {
      display: grid;
      grid-template-columns: 1fr 90px;
      gap: 8px;
      margin-bottom: 7px;
      align-items: center;
    }
    .bar .track {
      height: 10px;
      background: #edf2f5;
      border-radius: 999px;
      overflow: hidden;
    }
    .bar .fill {
      height: 100%;
      background: linear-gradient(90deg, #006d77, #0a9396);
      border-radius: 999px;
    }
    .bar .label {
      font-size: 11px;
      color: var(--muted);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
  </style>
  <script src="https://unpkg.com/chart.js"></script>
</head>
<body>
  <div class="wrap">
    <h1>Performance Audit Dashboard</h1>
    <div class="sub">Resumo consolidado de Lighthouse (mobile/desktop)</div>
    <div class="cards" id="cards"></div>
    <div class="section">
      <h2>Core Web Vitals - Distribuição</h2>
      <div style="display: flex; flex-wrap: wrap; gap: 20px; justify-content: center; margin-bottom: 20px;">
        <div style="width: 250px; height: 250px;"><canvas id="chartLCP"></canvas></div>
        <div style="width: 250px; height: 250px;"><canvas id="chartCLS"></canvas></div>
        <div style="width: 250px; height: 250px;"><canvas id="chartINP"></canvas></div>
      </div>
      <h2>Core Web Vitals - Piores páginas por indicador</h2>
      <div class="charts" id="cwvCharts"></div>
    </div>
    <div class="section">
      <h2>Piores resultados por score</h2>
      <table id="worstTable"></table>
    </div>
    <div class="section">
      <h2>Todos os relatórios</h2>
      <table id="allTable"></table>
    </div>
  </div>
  <script>
    const payload = ${dataJson};

    function scoreClass(score) {
      if (score < 50) return "bad";
      if (score < 80) return "warn";
      return "good";
    }
    function fmtNum(v, digits = 2) {
      if (v === null || v === undefined || Number.isNaN(v)) return "-";
      return Number(v).toFixed(digits);
    }
    function fmtMs(v) { return (v === null || v === undefined) ? "-" : (v / 1000).toFixed(2) + " s"; }
    function fmtMB(v) { return (v === null || v === undefined) ? "-" : Number(v).toFixed(2) + " MB"; }
    function metricValue(record, key) {
      if (!record || !record.metrics) return null;
      const v = record.metrics[key];
      return (v === null || v === undefined) ? null : Number(v);
    }
    function renderTopBars(container, title, rows, valueFormatter) {
      if (!rows.length) return '';
      const max = Math.max(...rows.map(r => r.value), 1);
      return '<article class="chart">' +
        '<h3>' + title + '</h3>' +
        rows.map(r => {
          const pct = Math.max(3, (r.value / max) * 100);
          return '<div class="bar">' +
            '<div><div class="label">' + (r.url || '-') + '</div><div class="track"><div class="fill" style="width:' + pct + '%"></div></div></div>' +
            '<strong>' + valueFormatter(r.value) + '</strong>' +
          '</div>';
        }).join('') +
      '</article>';
    }

    const cards = document.getElementById("cards");
    const allReports = payload.reports || [];
    const avgScore = (allReports.reduce((acc, r) => acc + (r.performanceScore || 0), 0) / Math.max(allReports.length, 1));
    const avgLcp = (allReports.reduce((acc, r) => acc + (r.metrics.lcp_ms || 0), 0) / Math.max(allReports.length, 1));
    const avgCls = (allReports.reduce((acc, r) => acc + (r.metrics.cls || 0), 0) / Math.max(allReports.length, 1));
    const avgMb = (allReports.reduce((acc, r) => acc + (r.diagnostics.total_mb || 0), 0) / Math.max(allReports.length, 1));
    const mobileCount = allReports.filter(r => r.strategy === "mobile").length;
    const desktopCount = allReports.filter(r => r.strategy === "desktop").length;

    const cardRows = [
      ["Total de auditorias", payload.summary.totalReports],
      ["Media de score", fmtNum(avgScore, 1)],
      ["LCP medio", fmtMs(avgLcp)],
      ["CLS medio", fmtNum(avgCls, 3)],
      ["Peso medio", fmtMB(avgMb)],
      ["Mobile", mobileCount],
      ["Desktop", desktopCount],
      ["Gerado em", payload.generatedAt],
    ];
    cards.innerHTML = cardRows.map(([k, v]) => '<div class="card"><h3>' + k + '</h3><div class="value">' + v + '</div></div>').join("");

    const cwvContainer = document.getElementById("cwvCharts");
    const withLcp = allReports
      .filter(r => metricValue(r, 'lcp_ms') !== null)
      .map(r => ({ url: r.finalUrl, value: metricValue(r, 'lcp_ms') }))
      .sort((a,b) => b.value - a.value)
      .slice(0, 8);
    const withCls = allReports
      .filter(r => metricValue(r, 'cls') !== null)
      .map(r => ({ url: r.finalUrl, value: metricValue(r, 'cls') }))
      .sort((a,b) => b.value - a.value)
      .slice(0, 8);
    const withInp = allReports
      .filter(r => metricValue(r, 'inp_ms') !== null)
      .map(r => ({ url: r.finalUrl, value: metricValue(r, 'inp_ms') }))
      .sort((a,b) => b.value - a.value)
      .slice(0, 8);
    const fallbackInp = allReports
      .filter(r => metricValue(r, 'tbt_ms') !== null)
      .map(r => ({ url: r.finalUrl, value: metricValue(r, 'tbt_ms') }))
      .sort((a,b) => b.value - a.value)
      .slice(0, 8);

    cwvContainer.innerHTML =
      renderTopBars(cwvContainer, 'LCP (piores URLs)', withLcp, v => fmtMs(v)) +
      renderTopBars(cwvContainer, 'CLS (piores URLs)', withCls, v => Number(v).toFixed(3)) +
      renderTopBars(cwvContainer, withInp.length ? 'INP (piores URLs)' : 'TBT (proxy de interatividade)', withInp.length ? withInp : fallbackInp, v => fmtMs(v));

    const worstTable = document.getElementById("worstTable");
    const worstRows = payload.summary.worstByScore || [];
    worstTable.innerHTML =
      '<thead><tr><th>URL</th><th>Estrategia</th><th>Score</th><th>LCP</th><th>CLS</th><th>Peso</th></tr></thead>' +
      '<tbody>' + worstRows.map((r) =>
        '<tr>' +
        '<td class="url">' + (r.url || '-') + '</td>' +
        '<td>' + r.strategy + '</td>' +
        '<td><span class="score ' + scoreClass(r.score) + '">' + fmtNum(r.score, 0) + '</span></td>' +
        '<td>' + fmtMs(r.lcp_ms) + '</td>' +
        '<td>' + fmtNum(r.cls, 3) + '</td>' +
        '<td>' + fmtMB(r.total_mb) + '</td>' +
        '</tr>'
      ).join("") + '</tbody>';

    const allTable = document.getElementById("allTable");
    const sorted = [...allReports].sort((a, b) => (a.performanceScore || 0) - (b.performanceScore || 0));
    allTable.innerHTML =
      '<thead><tr><th>URL</th><th>Estrategia</th><th>Score</th><th>FCP</th><th>LCP</th><th>INP</th><th>TBT</th><th>CLS</th><th>Peso</th><th>Top Oportunidade</th></tr></thead>' +
      '<tbody>' + sorted.map((r) => {
        const topOpp = (r.opportunities && r.opportunities.length > 0) ? r.opportunities[0] : null;
        const oppText = topOpp ? (topOpp.title + ' (' + fmtMs(topOpp.savings_ms) + ')') : '-';
        return '<tr>' +
          '<td class="url">' + (r.finalUrl || '-') + '</td>' +
          '<td>' + r.strategy + '</td>' +
          '<td><span class="score ' + scoreClass(r.performanceScore || 0) + '">' + fmtNum(r.performanceScore, 0) + '</span></td>' +
          '<td>' + fmtMs(r.metrics.fcp_ms) + '</td>' +
          '<td>' + fmtMs(r.metrics.lcp_ms) + '</td>' +
          '<td>' + fmtMs(r.metrics.inp_ms) + '</td>' +
          '<td>' + fmtMs(r.metrics.tbt_ms) + '</td>' +
          '<td>' + fmtNum(r.metrics.cls, 3) + '</td>' +
          '<td>' + fmtMB(r.diagnostics.total_mb) + '</td>' +
          '<td class="tiny">' + oppText + '</td>' +
          '</tr>';
      }).join("") + '</tbody>';

    // Chart.js Configuration
    const thresholds = {
      lcp: { good: 2500, poor: 4000 },
      cls: { good: 0.1, poor: 0.25 },
      inp: { good: 200, poor: 500 }, // using INP or TBT
    };

    function bucketMetrics(reports, extractFn, thresholdKey) {
      let good = 0, needsImprovement = 0, poor = 0;
      for (const r of reports) {
        const val = extractFn(r);
        if (val === null || val === undefined) continue;
        if (val <= thresholds[thresholdKey].good) {
          good++;
        } else if (val > thresholds[thresholdKey].poor) {
          poor++;
        } else {
          needsImprovement++;
        }
      }
      return [good, needsImprovement, poor];
    }

    const tLCP = bucketMetrics(allReports, r => metricValue(r, 'lcp_ms'), 'lcp');
    const tCLS = bucketMetrics(allReports, r => metricValue(r, 'cls'), 'cls');
    const tINP = bucketMetrics(allReports, r => metricValue(r, 'inp_ms') ?? metricValue(r, 'tbt_ms'), 'inp');

    const chartColors = ['#027a48', '#b54708', '#b42318'];
    const chartHoverColors = ['#039855', '#dc6803', '#d92d20'];
    const chartLabels = ['Bom', 'Precisa Melhorar', 'Ruim'];

    function createDoughnut(ctxId, title, data) {
      const ctx = document.getElementById(ctxId).getContext('2d');
      new Chart(ctx, {
        type: 'doughnut',
        data: {
          labels: chartLabels,
          datasets: [{
            data: data,
            backgroundColor: chartColors,
            hoverBackgroundColor: chartHoverColors,
            borderWidth: 0,
            hoverOffset: 4
          }]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '65%',
          plugins: {
            title: {
              display: true,
              text: title,
              font: { size: 14, weight: 'bold', family: '"IBM Plex Sans", sans-serif' },
              color: '#122025'
            },
            legend: {
              position: 'bottom',
              labels: {
                usePointStyle: true,
                boxWidth: 8,
                font: { size: 11, family: '"IBM Plex Sans", sans-serif' }
              }
            }
          }
        }
      });
    }

    if (allReports.length > 0) {
      createDoughnut('chartLCP', 'Largest Contentful Paint (LCP)', tLCP);
      createDoughnut('chartCLS', 'Cumulative Layout Shift (CLS)', tCLS);
      createDoughnut('chartINP', 'Interactivity (INP / TBT)', tINP);
    }
  </script>
</body>
</html>`;
}

function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!args.inputDir) {
    console.error("Use: node build-report.js --input-dir <pasta-com-jsons>");
    process.exit(1);
  }

  const inputDir = path.resolve(args.inputDir);
  const outputDir = path.resolve(args.outputDir || inputDir);
  fs.mkdirSync(outputDir, { recursive: true });

  const files = listAuditJsonFiles(inputDir);
  if (files.length === 0) {
    console.error(`Nenhum arquivo de auditoria encontrado em ${inputDir}`);
    process.exit(1);
  }

  const fullReports = [];
  const slimReports = [];
  for (const filePath of files) {
    const report = readJson(filePath);
    const slim = buildSlimRecord(filePath, report);
    fullReports.push({
      file: path.basename(filePath),
      strategy: slim.strategy,
      requestedUrl: slim.requestedUrl,
      finalUrl: slim.finalUrl,
      fetchTime: slim.fetchTime,
      lighthouseVersion: slim.lighthouseVersion,
      performanceScore: slim.performanceScore,
      report,
    });
    slimReports.push(slim);
  }

  const generatedAt = new Date().toISOString();
  const fullPayload = {
    generatedAt,
    totalReports: fullReports.length,
    reports: fullReports,
  };
  const slimPayload = {
    generatedAt,
    totalReports: slimReports.length,
    reports: slimReports,
  };
  const summary = aggregateSummary(slimReports);
  const dashboardPayload = {
    generatedAt,
    summary,
    reports: slimReports,
  };

  const fullPath = path.join(outputDir, "auditoria_consolidada.json");
  const slimPath = path.join(outputDir, "auditoria_consolidada_enxuta.json");
  const dashboardPath = path.join(outputDir, "dashboard.html");

  fs.writeFileSync(fullPath, JSON.stringify(fullPayload, null, 2));
  fs.writeFileSync(slimPath, JSON.stringify(slimPayload, null, 2));
  fs.writeFileSync(dashboardPath, createDashboardHtml(dashboardPayload));

  console.log(`Consolidado completo: ${fullPath}`);
  console.log(`Consolidado enxuto: ${slimPath}`);
  console.log(`Dashboard: ${dashboardPath}`);
}

main();
