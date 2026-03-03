const els = {
  homeUrl: document.getElementById('homeUrl'),
  discoverLimit: document.getElementById('discoverLimit'),
  discoverBtn: document.getElementById('discoverBtn'),
  selectAllBtn: document.getElementById('selectAllBtn'),
  clearSelectionBtn: document.getElementById('clearSelectionBtn'),
  addSelectedBtn: document.getElementById('addSelectedBtn'),
  discoverFeedback: document.getElementById('discoverFeedback'),
  discoveredList: document.getElementById('discoveredList'),
  projectName: document.getElementById('projectName'),
  urlsText: document.getElementById('urlsText'),
  mobile: document.getElementById('mobile'),
  desktop: document.getElementById('desktop'),
  runBtn: document.getElementById('runBtn'),
  refreshRunsBtn: document.getElementById('refreshRunsBtn'),
  analyzeMockBtn: document.getElementById('analyzeMockBtn'),
  analyzeDashboardBtn: document.getElementById('analyzeDashboardBtn'),
  reanalyzeDashboardBtn: document.getElementById('reanalyzeDashboardBtn'),
  runFeedback: document.getElementById('runFeedback'),
  analysisFeedback: document.getElementById('analysisFeedback'),
  statusBadge: document.getElementById('statusBadge'),
  jobMeta: document.getElementById('jobMeta'),
  logs: document.getElementById('logs'),
  outputs: document.getElementById('outputs'),
  dashboardContent: document.getElementById('dashboardContent'),
  selectedRunMeta: document.getElementById('selectedRunMeta'),
  runsList: document.getElementById('runsList'),
  quickWinsSummary: document.getElementById('quickWinsSummary'),
  llmHistoryList: document.getElementById('llmHistoryList'),
  quickWinsCharts: document.getElementById('quickWinsCharts'),
  quickWinsList: document.getElementById('quickWinsList'),
  deepUrlSelect: document.getElementById('deepUrlSelect'),
  deepStrategy: document.getElementById('deepStrategy'),
  deepUrlInput: document.getElementById('deepUrlInput'),
  deepAnalyzeBtn: document.getElementById('deepAnalyzeBtn'),
  deepAnalyzeForceBtn: document.getElementById('deepAnalyzeForceBtn'),
  deepFeedback: document.getElementById('deepFeedback'),
  deepHistoryList: document.getElementById('deepHistoryList'),
};

let currentJobId = null;
let pollTimer = null;
let discoveredUrls = [];
let selectedRunId = null;
let cachedRuns = [];
let selectedRunHistory = [];
let runUrlOptions = [];

function escapeHtml(text) {
  return String(text)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function setFeedback(message, type = 'info') {
  els.runFeedback.textContent = message;
  els.runFeedback.style.color = type === 'error' ? 'var(--danger)' : 'var(--muted)';
}

function setDiscoverFeedback(message, type = 'info') {
  els.discoverFeedback.textContent = message;
  els.discoverFeedback.style.color = type === 'error' ? 'var(--danger)' : 'var(--muted)';
}

function setAnalysisFeedback(message, type = 'info') {
  els.analysisFeedback.textContent = message;
  els.analysisFeedback.style.color = type === 'error' ? 'var(--danger)' : 'var(--muted)';
}

function setDeepFeedback(message, type = 'info') {
  if (!els.deepFeedback) return;
  els.deepFeedback.textContent = message;
  els.deepFeedback.style.color = type === 'error' ? 'var(--danger)' : 'var(--muted)';
}

function setBadge(status) {
  const s = status || 'idle';
  els.statusBadge.className = `badge ${s}`;
  els.statusBadge.textContent = s;
  // Sync sidebar pill
  const pill = document.getElementById('statusPill');
  if (pill) { pill.className = `nav-pill ${s}`; pill.textContent = s; }
  // Sync sidebar dot
  const dot = document.getElementById('sidebarDot');
  if (dot) dot.className = `run-dot ${s}`;
}

function renderDiscoveredList() {
  if (!discoveredUrls.length) {
    els.discoveredList.innerHTML = '<p class="small">Nenhuma URL descoberta ainda.</p>';
    return;
  }

  els.discoveredList.innerHTML = discoveredUrls.map((url, index) => `
    <label class="discovered-item">
      <input type="checkbox" data-discovered-index="${index}" checked />
      <span>${escapeHtml(url)}</span>
    </label>
  `).join('');
}

function getSelectedDiscoveredUrls() {
  const selected = [];
  els.discoveredList.querySelectorAll('input[data-discovered-index]').forEach((input) => {
    if (!input.checked) return;
    const idx = Number(input.getAttribute('data-discovered-index'));
    if (Number.isInteger(idx) && discoveredUrls[idx]) selected.push(discoveredUrls[idx]);
  });
  return selected;
}

function mergeUrlsIntoTextarea(urls) {
  const current = new Set(
    els.urlsText.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  );
  for (const url of urls) current.add(url);
  els.urlsText.value = `${Array.from(current).join('\n')}${current.size ? '\n' : ''}`;
}

function parseTextareaUrls() {
  return [...new Set(
    els.urlsText.value
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
  )];
}

function countBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!key) continue;
    map.set(key, (map.get(key) || 0) + 1);
  }
  return map;
}

function renderBars(title, entries, order = []) {
  const normalized = order.length
    ? order.map((k) => [k, entries.get(k) || 0])
    : Array.from(entries.entries());
  const max = Math.max(1, ...normalized.map(([, v]) => v));
  return `
    <article class="chart-card">
      <h4>${escapeHtml(title)}</h4>
      <div class="bars">
        ${normalized.map(([label, value]) => `
          <div class="bar-row">
            <span>${escapeHtml(label)}</span>
            <div class="bar-track">
              <div class="bar-fill ${escapeHtml(String(label).toLowerCase())}" style="width:${(value / max) * 100}%"></div>
            </div>
            <strong>${value}</strong>
          </div>
        `).join('')}
      </div>
    </article>
  `;
}

function renderQuickWinsCharts(items) {
  if (!Array.isArray(items) || items.length === 0) {
    els.quickWinsCharts.innerHTML = '';
    return;
  }
  const severityMap = countBy(items, (row) => row.severidade || 'na');
  const quickWins = items.flatMap((row) => Array.isArray(row.quick_wins) ? row.quick_wins : []);
  const priorityMap = countBy(quickWins, (q) => q.prioridade || 'N/A');
  const effortMap = countBy(quickWins, (q) => q.esforco || 'N/A');

  els.quickWinsCharts.innerHTML = [
    renderBars('Severidade por URL', severityMap, ['critica', 'alta', 'media', 'baixa']),
    renderBars('Prioridade dos Quick-wins', priorityMap, ['P0', 'P1', 'P2']),
    renderBars('Esforço estimado', effortMap, ['baixo', 'medio', 'alto']),
  ].join('');
}

function resetQuickWinsView(message = 'Selecione um run e gere/carregue quick-wins para este contexto.') {
  els.quickWinsSummary.innerHTML = `<p class="small">${escapeHtml(message)}</p>`;
  els.quickWinsCharts.innerHTML = '';
  els.quickWinsList.innerHTML = '<p class="small">Sem dados carregados para este run.</p>';
}

function formatDate(iso) {
  if (!iso) return '-';
  try {
    return new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
  } catch (_) { return iso; }
}

function renderLlmHistory(entries) {
  if (!Array.isArray(entries) || entries.length === 0) {
    els.llmHistoryList.innerHTML = '';
    return;
  }

  els.llmHistoryList.innerHTML = `
    <p class="small" style="margin-bottom:8px"><strong style="color:var(--text-secondary)">Histórico LLM</strong> — clique para carregar sem nova chamada à API.</p>
    ${entries.map((entry) => `
      <div class="row-item">
        <span class="small">${escapeHtml(formatDate(entry.createdAt))} · <span style="font-family:var(--font-mono);font-size:11px">${escapeHtml(entry.model || '-')}</span></span>
        <button class="btn btn--ghost btn--sm" data-load-llm-entry="${escapeHtml(entry.id)}">Carregar</button>
      </div>
    `).join('')}
  `;

  els.llmHistoryList.querySelectorAll('button[data-load-llm-entry]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const entryId = btn.getAttribute('data-load-llm-entry');
      loadLlmHistoryEntry(entryId);
    });
  });
}

async function loadRunLlmHistory(runId, options = {}) {
  if (!runId) return;
  try {
    const data = await api(`/api/llm-history-run?runId=${encodeURIComponent(runId)}`);
    selectedRunHistory = Array.isArray(data.entries) ? data.entries : [];
    renderLlmHistory(selectedRunHistory);
    if (options.autoLoadLatest && selectedRunHistory.length > 0) {
      await loadLlmHistoryEntry(selectedRunHistory[0].id, { silent: true });
    } else if (options.autoLoadLatest && selectedRunHistory.length === 0) {
      resetQuickWinsView('Este run não possui histórico de quick-wins ainda.');
    }
  } catch (_) {
    selectedRunHistory = [];
    renderLlmHistory([]);
    if (options.autoLoadLatest) {
      resetQuickWinsView('Não foi possível carregar histórico LLM deste run.');
    }
  }
}

function renderRunUrlOptions() {
  if (!els.deepUrlSelect) return;
  if (!runUrlOptions.length) {
    els.deepUrlSelect.innerHTML = '<option value="">(sem URLs no run)</option>';
    return;
  }
  els.deepUrlSelect.innerHTML = runUrlOptions.map((item) =>
    `<option value="${escapeHtml(item.url)}|||${escapeHtml(item.strategy || 'mobile')}">${escapeHtml(item.url)} (${escapeHtml(item.strategy || 'mobile')})</option>`
  ).join('');
}

async function loadRunUrlsForDeep(runId) {
  runUrlOptions = [];
  renderRunUrlOptions();
  if (!runId) return;
  const run = cachedRuns.find((r) => r.id === runId);
  if (run && !run.hasSlim) {
    setDeepFeedback('Este run não possui JSON enxuto. Gere a consolidação primeiro.', 'error');
    return;
  }
  try {
    let data;
    try {
      data = await api(`/api/run-urls?runId=${encodeURIComponent(runId)}`);
    } catch (_) {
      data = await api(`/api/urls-by-run?runId=${encodeURIComponent(runId)}`);
    }
    runUrlOptions = Array.isArray(data.urls) ? data.urls : [];
    renderRunUrlOptions();
    if (runUrlOptions.length === 0) {
      setDeepFeedback('Nenhuma URL encontrada para este run.', 'error');
    } else {
      setDeepFeedback(`${runUrlOptions.length} URL(s) carregadas para aprofundamento.`);
    }
  } catch (_) {
    runUrlOptions = [];
    renderRunUrlOptions();
    setDeepFeedback('Não foi possível carregar URLs do run.', 'error');
  }
}

async function loadLlmHistoryEntry(entryId, options = {}) {
  if (!selectedRunId || !entryId) return;
  try {
    const data = await api(`/api/llm-history-entry?runId=${encodeURIComponent(selectedRunId)}&entryId=${encodeURIComponent(entryId)}`);
    const response = data?.response || null;
    if (!response) throw new Error('Entrada sem payload de resposta.');
    renderMockAnalysis(response);
    if (!options.silent) setAnalysisFeedback(`Histórico carregado: ${entryId}`);
  } catch (err) {
    if (!options.silent) setAnalysisFeedback(err.message, 'error');
  }
}

function renderMockAnalysis(result) {
  const summary = result?.resumo_geral || {};
  const sourceLabel = result?.isMock ? 'simulação (mock)' : `OpenRouter · ${escapeHtml(result?.model || '')}`;
  els.quickWinsSummary.innerHTML = `
    <div class="analysis-grid">
      <div class="analysis-kpi"><span>Total URLs</span><strong>${summary.total_urls ?? '-'}</strong></div>
      <div class="analysis-kpi"><span>Críticas</span><strong style="color:var(--danger)">${summary.criticas ?? '-'}</strong></div>
      <div class="analysis-kpi"><span>Altas</span><strong style="color:var(--warn)">${summary.altas ?? '-'}</strong></div>
      <div class="analysis-kpi"><span>Gerado em</span><strong style="font-size:14px">${escapeHtml(formatDate(result.generatedAt))}</strong></div>
      ${result?.cached ? `<div class="analysis-kpi"><span>Cache</span><strong style="color:var(--ok)">✓ Sim</strong></div>` : ''}
    </div>
    <p class="small">Fonte: ${sourceLabel}${summary.top_3_riscos?.length ? ` · Top riscos: ${escapeHtml(summary.top_3_riscos.slice(0,2).join('; '))}...` : ''}</p>
  `;

  const items = Array.isArray(result?.urls) ? result.urls : [];
  renderQuickWinsCharts(items);
  if (!items.length) {
    els.quickWinsList.innerHTML = '<p class="small">Sem itens para exibir.</p>';
    return;
  }

  els.quickWinsList.innerHTML = items.map((row) => {
    const lcp = row.metricas_mock?.lcp_ms ?? row.metrics?.lcp_ms ?? null;
    const cls = row.metricas_mock?.cls ?? row.metrics?.cls ?? null;
    const score = row.score ?? null;
    return `
    <article class="quickwin-card">
      <header class="quickwin-head">
        <h3>${escapeHtml(row.url)}</h3>
        <span class="badge ${escapeHtml(row.severidade || '')}">${escapeHtml(row.severidade || '-')}</span>
      </header>
      <div class="quickwin-metrics">
        ${score !== null ? `<div class="metric-pill"><span class="metric-name">Score</span><span class="metric-value">${escapeHtml(String(score))}</span></div>` : ''}
        ${lcp !== null ? `<div class="metric-pill"><span class="metric-name">LCP</span><span class="metric-value">${escapeHtml(String(lcp))} ms</span></div>` : ''}
        ${cls !== null ? `<div class="metric-pill"><span class="metric-name">CLS</span><span class="metric-value">${escapeHtml(String(cls))}</span></div>` : ''}
        <div class="metric-pill"><span class="metric-name">Strategy</span><span class="metric-value">${escapeHtml(row.strategy || '-')}</span></div>
      </div>
      <div class="quickwin-body">
        ${(row.problemas_principais || []).length ? `
        <div class="quickwin-block">
          <h4>Problemas identificados</h4>
          <ul>
            ${(row.problemas_principais || []).map((p) => `<li>${escapeHtml(p)}</li>`).join('')}
          </ul>
        </div>` : ''}
        ${Array.isArray(row.evidencias) && row.evidencias.length ? `
        <div class="quickwin-block">
          <h4>Evidências</h4>
          <ul>
            ${row.evidencias.map((ev) => `
              <li>
                <strong>${escapeHtml(ev.metrica || '-')}:</strong> ${escapeHtml(ev.valor || '-')}
                <span class="detail">${escapeHtml(ev.explicacao || '')}</span>
              </li>
            `).join('')}
          </ul>
        </div>` : ''}
        ${(row.quick_wins || []).length ? `
        <div class="quickwin-block">
          <h4>Quick-wins sugeridos</h4>
          <ul>
            ${(row.quick_wins || []).map((q) => {
              const pClass = (q.prioridade || '').toLowerCase();
              return `
              <li>
                <strong>${escapeHtml(q.titulo || q.acao || 'Ação')}</strong>
                <div class="tag-row">
                  <span class="tag ${escapeHtml(pClass)}">${escapeHtml(q.prioridade || '-')}</span>
                  ${q.esforco ? `<span class="tag">${escapeHtml(q.esforco)}</span>` : ''}
                  ${q.owner_sugerido ? `<span class="tag">${escapeHtml(q.owner_sugerido)}</span>` : ''}
                  ${q.estimativa ? `<span class="tag">${escapeHtml(q.estimativa)}</span>` : ''}
                </div>
                ${q.por_que ? `<span class="detail">Por quê: ${escapeHtml(q.por_que)}</span>` : ''}
                ${q.impacto_estimado ? `<span class="detail">Impacto: ${escapeHtml(q.impacto_estimado)}</span>` : ''}
                ${q.impacto_metricas ? `<span class="detail">Métricas: LCP ${escapeHtml(q.impacto_metricas.lcp_ms || '-')} · CLS ${escapeHtml(q.impacto_metricas.cls || '-')} · TBT ${escapeHtml(q.impacto_metricas.tbt_ms || '-')} · Score ${escapeHtml(q.impacto_metricas.score || '-')}</span>` : ''}
                ${Array.isArray(q.como_implementar) && q.como_implementar.length ? `<span class="detail">Como: ${escapeHtml(q.como_implementar.join(' · '))}</span>` : ''}
                ${Array.isArray(q.criterio_aceite) && q.criterio_aceite.length ? `<span class="detail">Aceite: ${escapeHtml(q.criterio_aceite.join(' · '))}</span>` : ''}
              </li>`;
            }).join('')}
          </ul>
        </div>` : ''}
      </div>
    </article>`;
  }).join('');
}

function setRunning(disabled) {
  els.runBtn.disabled = disabled;
  els.refreshRunsBtn.disabled = disabled;
}

function extractRunIdFromArtifactsHref(href) {
  if (!href) return null;
  const match = String(href).match(/^\/artifacts\/([^/]+)\//);
  return match ? match[1] : null;
}

function setSelectedRun(runId) {
  const previousRunId = selectedRunId;
  selectedRunId = runId || null;
  if (selectedRunId) {
    els.selectedRunMeta.textContent = `Run: ${selectedRunId}`;
    // Sync sidebar
    const label = document.getElementById('sidebarRunLabel');
    if (label) label.textContent = selectedRunId;
    if (selectedRunId !== previousRunId) {
      resetQuickWinsView(`Run alterado para ${selectedRunId}. Carregando contexto...`);
      loadDashboard(selectedRunId);
    }
    loadRunUrlsForDeep(selectedRunId);
    loadRunLlmHistory(selectedRunId, { autoLoadLatest: true });
  } else {
    els.selectedRunMeta.textContent = 'Nenhum run selecionado.';
    const label = document.getElementById('sidebarRunLabel');
    if (label) label.textContent = 'Nenhum run ativo';
    selectedRunHistory = [];
    renderLlmHistory([]);
    loadRunUrlsForDeep(null);
    resetQuickWinsView();
    showDashboardEmpty();
  }
}

function showDashboardEmpty() {
  els.dashboardContent.innerHTML = `
    <div class="db-empty">
      <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
      <p>Selecione um run no <strong>Histórico</strong> para visualizar o dashboard.</p>
    </div>`;
}

function renderOutputs(outputs) {
  if (!outputs) {
    els.outputs.innerHTML = '';
    return;
  }
  const entries = Object.entries(outputs).filter(([, href]) => !!href);
  els.outputs.innerHTML = entries
    .map(([label, href]) => `<a class="output-link" target="_blank" rel="noopener" href="${href}">${label}: ${href}</a>`)
    .join('');
  if (outputs.slim || outputs.dashboard) {
    const runId = extractRunIdFromArtifactsHref(outputs.slim || outputs.dashboard);
    if (runId) setSelectedRun(runId);
  }
}

async function loadDashboard(runId) {
  if (!runId) { showDashboardEmpty(); return; }
  const run = cachedRuns.find(r => r.id === runId);
  if (!run?.hasSlim) {
    els.dashboardContent.innerHTML = `<div class="db-empty"><svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="12" y1="8" x2="12" y2="12"/><line x1="12" y1="16" x2="12.01" y2="16"/></svg><p>Este run ainda não possui dados consolidados.</p></div>`;
    return;
  }
  try {
    const res = await fetch(`/artifacts/${encodeURIComponent(runId)}/auditoria_consolidada_enxuta.json`);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const slimPayload = await res.json();
    renderDashboard(slimPayload);
  } catch (err) {
    els.dashboardContent.innerHTML = `<div class="db-empty"><p>Não foi possível carregar o dashboard: ${escapeHtml(err.message)}</p></div>`;
  }
}

function scoreClass(s) {
  if (s == null) return 'warn';
  if (s < 50) return 'bad';
  if (s < 80) return 'warn';
  return 'good';
}

function fmtMs(v) {
  if (v == null || !Number.isFinite(v)) return '-';
  return `${(v / 1000).toFixed(2)} s`;
}

function fmtNum(v, d = 2) {
  if (v == null || !Number.isFinite(v)) return '-';
  return Number(v).toFixed(d);
}

function fmtMB(v) {
  if (v == null || !Number.isFinite(v)) return '-';
  return `${Number(v).toFixed(2)} MB`;
}

function dbAvg(reports, fn) {
  const vals = reports.map(fn).filter(v => Number.isFinite(v));
  if (!vals.length) return null;
  return vals.reduce((a, b) => a + b, 0) / vals.length;
}

function scoreRingSvg(score, cls) {
  const r = 28; const circ = 2 * Math.PI * r;
  const pct = score != null ? Math.min(score, 100) / 100 : 0;
  const offset = circ * (1 - pct);
  return `
    <div class="db-score-ring-wrap">
      <svg width="72" height="72" viewBox="0 0 72 72">
        <circle class="db-score-ring-track" cx="36" cy="36" r="${r}" fill="none" stroke-width="7"/>
        <circle class="db-score-ring-fill ${cls}" cx="36" cy="36" r="${r}" fill="none" stroke-width="7"
          stroke-dasharray="${circ.toFixed(1)}" stroke-dashoffset="${offset.toFixed(1)}"/>
      </svg>
      <div class="db-score-label">${score != null ? Math.round(score) : '-'}</div>
    </div>`;
}

function dbBarChart(title, rows, fmtFn, colorFn) {
  if (!rows.length) return '';
  const maxVal = Math.max(...rows.map(r => r.value || 0), 1);
  return `
    <div class="db-chart-card">
      <div class="db-chart-head">${escapeHtml(title)}</div>
      <div class="db-chart-body">
        ${rows.map(r => {
          const pct = Math.max(3, ((r.value || 0) / maxVal) * 100);
          const urlShort = (r.url || '-').replace(/^https?:\/\/[^/]+/, '').slice(0, 40) || '/';
          const cls = colorFn ? colorFn(r.value) : '';
          return `<div class="db-bar-row">
            <div>
              <div class="db-bar-label" title="${escapeHtml(r.url || '-')}">${escapeHtml(urlShort)}</div>
              <div class="db-bar-track"><div class="db-bar-fill ${cls}" style="width:${pct}%"></div></div>
            </div>
            <span class="db-bar-val">${escapeHtml(fmtFn(r.value))}</span>
          </div>`;
        }).join('')}
      </div>
    </div>`;
}

let dbSortKey = 'performanceScore';
let dbSortDir = 1;

function renderDashboard(slimPayload) {
  const reports = Array.isArray(slimPayload?.reports) ? slimPayload.reports : [];
  if (!reports.length) {
    els.dashboardContent.innerHTML = `<div class="db-empty"><p>Nenhum relatório encontrado neste run.</p></div>`;
    return;
  }

  const avgScore     = dbAvg(reports, r => r.performanceScore);
  const avgLcp       = dbAvg(reports, r => r.metrics?.lcp_ms);
  const avgCls       = dbAvg(reports, r => r.metrics?.cls);
  const avgTbt       = dbAvg(reports, r => r.metrics?.tbt_ms);
  const avgMb        = dbAvg(reports, r => r.diagnostics?.total_mb);
  const mobileCount  = reports.filter(r => r.strategy === 'mobile').length;
  const desktopCount = reports.filter(r => r.strategy === 'desktop').length;

  // KPIs
  const kpis = [
    { label: 'Auditorias', value: String(reports.length), sub: `${mobileCount}M · ${desktopCount}D` },
    { label: 'Score médio', value: avgScore != null ? fmtNum(avgScore, 0) : '-', sub: '' },
    { label: 'LCP médio', value: fmtMs(avgLcp), sub: '' },
    { label: 'CLS médio', value: fmtNum(avgCls, 3), sub: '' },
    { label: 'TBT médio', value: fmtMs(avgTbt), sub: '' },
    { label: 'Peso médio', value: fmtMB(avgMb), sub: '' },
  ];
  const kpiHtml = `<div class="db-kpi-grid">${kpis.map(k => `
    <div class="db-kpi">
      <span class="db-kpi-label">${escapeHtml(k.label)}</span>
      <span class="db-kpi-value">${escapeHtml(k.value)}</span>
      ${k.sub ? `<span class="db-kpi-sub">${escapeHtml(k.sub)}</span>` : ''}
    </div>`).join('')}</div>`;

  // Score rings by strategy
  const strategies = [...new Set(reports.map(r => r.strategy))];
  const ringsHtml = `<div class="db-score-rings">${strategies.map(strategy => {
    const rows = reports.filter(r => r.strategy === strategy);
    const avgS = dbAvg(rows, r => r.performanceScore);
    const avgL = dbAvg(rows, r => r.metrics?.lcp_ms);
    const avgC = dbAvg(rows, r => r.metrics?.cls);
    const cls = scoreClass(avgS);
    return `<div class="db-score-card">
      ${scoreRingSvg(avgS != null ? Math.round(avgS) : null, cls)}
      <div class="db-score-info">
        <div class="db-score-strategy">${escapeHtml(strategy)}</div>
        <div class="db-score-meta">
          <span>${rows.length} relatório${rows.length !== 1 ? 's' : ''}</span>
          <span>LCP: ${fmtMs(avgL)}</span>
          <span>CLS: ${fmtNum(avgC, 3)}</span>
        </div>
      </div>
    </div>`;
  }).join('')}</div>`;

  // Bar charts: worst by LCP, CLS, TBT
  const topLcp = [...reports].filter(r => r.metrics?.lcp_ms != null)
    .sort((a, b) => b.metrics.lcp_ms - a.metrics.lcp_ms).slice(0, 8)
    .map(r => ({ url: r.finalUrl, value: r.metrics.lcp_ms }));
  const topCls = [...reports].filter(r => r.metrics?.cls != null)
    .sort((a, b) => b.metrics.cls - a.metrics.cls).slice(0, 8)
    .map(r => ({ url: r.finalUrl, value: r.metrics.cls }));
  const topTbt = [...reports].filter(r => r.metrics?.tbt_ms != null)
    .sort((a, b) => b.metrics.tbt_ms - a.metrics.tbt_ms).slice(0, 8)
    .map(r => ({ url: r.finalUrl, value: r.metrics.tbt_ms }));

  const chartsHtml = `<div class="db-bar-charts">
    ${dbBarChart('LCP — Piores URLs', topLcp, fmtMs, v => v > 4000 ? 'bad' : v > 2500 ? 'warn' : '')}
    ${dbBarChart('CLS — Piores URLs', topCls, v => fmtNum(v, 3), v => v > 0.25 ? 'bad' : v > 0.1 ? 'warn' : '')}
    ${dbBarChart('TBT — Piores URLs', topTbt, fmtMs, v => v > 600 ? 'bad' : v > 200 ? 'warn' : '')}
  </div>`;

  // Table: all reports
  const tableRows = [...reports].sort((a, b) => {
    const av = a[dbSortKey] ?? a.metrics?.[dbSortKey] ?? 0;
    const bv = b[dbSortKey] ?? b.metrics?.[dbSortKey] ?? 0;
    return dbSortDir * (Number(av) - Number(bv));
  });

  const tableHtml = `
    <div class="db-section">
      <div class="db-section-header">
        <span class="db-section-title">Todos os relatórios</span>
        <span class="small">${reports.length} registros · clique no cabeçalho para ordenar</span>
      </div>
      <div class="db-table-wrap">
        <table class="db-table" id="dbTable">
          <thead><tr>
            <th data-sort-key="finalUrl">URL</th>
            <th data-sort-key="strategy">Estratégia</th>
            <th data-sort-key="performanceScore">Score</th>
            <th data-sort-key="fcp_ms">FCP</th>
            <th data-sort-key="lcp_ms">LCP</th>
            <th data-sort-key="tbt_ms">TBT</th>
            <th data-sort-key="cls">CLS</th>
            <th data-sort-key="total_mb">Peso</th>
            <th>Top Oportunidade</th>
          </tr></thead>
          <tbody>
            ${tableRows.map(r => {
              const sc = scoreClass(r.performanceScore);
              const topOpp = r.opportunities?.[0];
              const oppText = topOpp ? `${topOpp.title} (${fmtMs(topOpp.savings_ms)})` : '-';
              return `<tr>
                <td class="url-cell">${escapeHtml(r.finalUrl || '-')}</td>
                <td><span class="strategy-pill ${escapeHtml(r.strategy || '')}">${escapeHtml(r.strategy || '-')}</span></td>
                <td><span class="score-badge ${sc}">${fmtNum(r.performanceScore, 0)}</span></td>
                <td class="mono">${fmtMs(r.metrics?.fcp_ms)}</td>
                <td class="mono">${fmtMs(r.metrics?.lcp_ms)}</td>
                <td class="mono">${fmtMs(r.metrics?.tbt_ms)}</td>
                <td class="mono">${fmtNum(r.metrics?.cls, 3)}</td>
                <td class="mono">${fmtMB(r.diagnostics?.total_mb)}</td>
                <td class="small">${escapeHtml(oppText)}</td>
              </tr>`;
            }).join('')}
          </tbody>
        </table>
      </div>
    </div>`;

  els.dashboardContent.innerHTML = kpiHtml + ringsHtml + chartsHtml + tableHtml;

  // Sortable columns
  els.dashboardContent.querySelectorAll('#dbTable thead th[data-sort-key]').forEach(th => {
    th.addEventListener('click', () => {
      const key = th.getAttribute('data-sort-key');
      if (dbSortKey === key) dbSortDir *= -1;
      else { dbSortKey = key; dbSortDir = 1; }
      renderDashboard(slimPayload);
    });
  });
}

async function api(path, options) {
  const res = await fetch(path, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Erro HTTP ${res.status}`);
  return data;
}

async function refreshRuns() {
  try {
    const data = await api('/api/runs');
    cachedRuns = Array.isArray(data.runs) ? data.runs : [];
    renderRuns(data.runs || []);
    if (!selectedRunId) {
      const latestWithSlim = cachedRuns.find((run) => run.hasSlim);
      if (latestWithSlim) setSelectedRun(latestWithSlim.id);
    }
    if (!currentJobId && data.activeJobId) {
      currentJobId = data.activeJobId;
      setBadge('running');
      setRunning(true);
      if (pollTimer) clearTimeout(pollTimer);
      pollJob();
    }
  } catch (err) {
    setFeedback(err.message, 'error');
  }
}

function renderRuns(runs) {
  if (!runs.length) {
    els.runsList.innerHTML = `
      <div class="empty-state">
        <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v5h5"/><path d="M3.05 13A9 9 0 1 0 6 5.3L3 8"/></svg>
        <p>Sem execuções ainda. Inicie uma auditoria para começar.</p>
      </div>`;
    return;
  }

  els.runsList.innerHTML = runs.map((run) => {
    const badge = run.status || (run.hasDashboard ? 'completed' : 'idle');
    return `
      <article class="run-item">
        <div class="top">
          <span class="run-id">${escapeHtml(run.id)}</span>
          <span class="badge ${escapeHtml(badge)}">${escapeHtml(badge)}</span>
        </div>
        <div class="run-date">${escapeHtml(formatDate(run.generatedAt))} · ${escapeHtml(String(run.totalRuns ?? '-'))} auditorias</div>
        <div class="run-actions">
          ${run.paths.dashboard ? `<button data-dashboard="${escapeHtml(run.paths.dashboard)}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="20" x2="18" y2="10"/><line x1="12" y1="20" x2="12" y2="4"/><line x1="6" y1="20" x2="6" y2="14"/></svg>
            Dashboard</button>` : ''}
          ${run.hasSlim ? `<button data-analyze-run="${escapeHtml(run.id)}">
            <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>
            Quick-wins</button>` : ''}
          ${run.paths.slim ? `<a class="output-link" href="${escapeHtml(run.paths.slim)}" target="_blank" rel="noopener">JSON</a>` : ''}
          ${run.paths.dir ? `<a class="output-link" href="${escapeHtml(run.paths.dir)}" target="_blank" rel="noopener">Pasta</a>` : ''}
        </div>
      </article>
    `;
  }).join('');

  els.runsList.querySelectorAll('button[data-dashboard]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const href = btn.getAttribute('data-dashboard');
      const runId = extractRunIdFromArtifactsHref(href);
      setSelectedRun(runId);
      setFeedback(`Dashboard carregado: run ${runId}`);
      // switch to dashboard tab
      const navDash = document.querySelector('.nav-item[data-tab="dashboard"]');
      if (navDash) navDash.click();
    });
  });

  els.runsList.querySelectorAll('button[data-analyze-run]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const runId = btn.getAttribute('data-analyze-run');
      if (!runId) return;
      // switch to quickwins tab
      const navQW = document.querySelector('.nav-item[data-tab="quickwins"]');
      if (navQW) navQW.click();
      await analyzeMockByRunId(runId);
    });
  });
}

function inferRunIdFromDashboardFrame() {
  // No longer uses an iframe; just return the current selectedRunId
  return selectedRunId || null;
}

function pickFallbackRunId() {
  const byFrame = inferRunIdFromDashboardFrame();
  if (byFrame) return byFrame;
  if (selectedRunId) return selectedRunId;
  const latestWithSlim = cachedRuns.find((run) => run.hasSlim);
  return latestWithSlim ? latestWithSlim.id : null;
}

async function pollJob() {
  if (!currentJobId) return;
  try {
    const job = await api(`/api/jobs/${currentJobId}`);
    setBadge(job.status);
    els.jobMeta.textContent = `${job.id} · ${job.urls.length} URL(s) · ${job.strategies.join(', ')}`;
    els.logs.textContent = (job.logs || []).join('\n');
    els.logs.scrollTop = els.logs.scrollHeight;
    renderOutputs(job.outputs);

    if (job.status === 'running') {
      pollTimer = setTimeout(pollJob, 2000);
      return;
    }

    setRunning(false);
    if (job.status === 'completed') {
      setFeedback('Auditoria finalizada com sucesso.');
      await refreshRuns();
    } else {
      setFeedback(job.error || 'Falha na auditoria.', 'error');
    }
    currentJobId = null;
    if (pollTimer) clearTimeout(pollTimer);
  } catch (err) {
    setRunning(false);
    setFeedback(err.message, 'error');
    currentJobId = null;
    if (pollTimer) clearTimeout(pollTimer);
    await refreshRuns();
  }
}

async function startRun() {
  const urlsText = els.urlsText.value.trim();
  const strategies = [];
  if (els.mobile.checked) strategies.push('mobile');
  if (els.desktop.checked) strategies.push('desktop');

  if (!urlsText) {
    setFeedback('Informe ao menos uma URL.', 'error');
    return;
  }
  if (!strategies.length) {
    setFeedback('Selecione ao menos uma estratégia.', 'error');
    return;
  }

  try {
    setRunning(true);
    setFeedback('Iniciando job...');
    renderOutputs(null);
    els.logs.textContent = 'Preparando execução...';

    const payload = {
      projectName: els.projectName.value.trim(),
      urlsText,
      strategies,
    };

    const result = await api('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    currentJobId = result.jobId;
    setBadge('running');
    setFeedback(`Job iniciado: ${currentJobId}`);
    if (pollTimer) clearTimeout(pollTimer);
    pollJob();
  } catch (err) {
    setRunning(false);
    setFeedback(err.message, 'error');
  }
}

async function discoverUrls() {
  const homeUrl = els.homeUrl.value.trim();
  const limit = Number(els.discoverLimit.value || 60);
  if (!homeUrl) {
    setDiscoverFeedback('Informe a URL inicial para descoberta.', 'error');
    return;
  }

  try {
    els.discoverBtn.disabled = true;
    setDiscoverFeedback('Buscando URLs...');
    const result = await api('/api/discover', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ homeUrl, limit }),
    });
    discoveredUrls = result.urls || [];
    renderDiscoveredList();
    setDiscoverFeedback(`${discoveredUrls.length} URL(s) encontradas em ${result.sourceUrl}.`);
  } catch (err) {
    setDiscoverFeedback(err.message, 'error');
  } finally {
    els.discoverBtn.disabled = false;
  }
}

function setAllDiscovered(checked) {
  els.discoveredList.querySelectorAll('input[data-discovered-index]').forEach((input) => {
    input.checked = checked;
  });
}

function addSelectedDiscovered() {
  const selected = getSelectedDiscoveredUrls();
  if (!selected.length) {
    setDiscoverFeedback('Nenhuma URL selecionada.', 'error');
    return;
  }
  mergeUrlsIntoTextarea(selected);
  setDiscoverFeedback(`${selected.length} URL(s) adicionadas para auditoria.`);
}

async function analyzeWithMockLlm() {
  const urls = parseTextareaUrls();
  if (!urls.length) {
    setAnalysisFeedback('Adicione URLs antes de gerar os quick-wins.', 'error');
    return;
  }
  const strategies = [];
  if (els.mobile.checked) strategies.push('mobile');
  if (els.desktop.checked) strategies.push('desktop');

  try {
    els.analyzeMockBtn.disabled = true;
    setAnalysisFeedback('Gerando análise via LLM...');
    const result = await api('/api/llm-analyze', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ urls, strategies }),
    });
    renderMockAnalysis(result);
    setAnalysisFeedback('Análise LLM gerada com sucesso.');
  } catch (err) {
    setAnalysisFeedback(err.message, 'error');
  } finally {
    els.analyzeMockBtn.disabled = false;
  }
}

async function analyzeMockByRunId(runId, options = {}) {
  const effectiveRunId = runId || pickFallbackRunId();
  if (!effectiveRunId) {
    setAnalysisFeedback('Nenhum run com JSON enxuto disponível para análise.', 'error');
    return;
  }
  try {
    els.analyzeDashboardBtn.disabled = true;
    setAnalysisFeedback(`Gerando quick-wins via LLM do run ${effectiveRunId}${options.force ? ' (forçando nova análise)' : ''}...`);
    const result = await api('/api/llm-analyze-run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ runId: effectiveRunId, force: Boolean(options.force) }),
    });
    setSelectedRun(effectiveRunId);
    renderMockAnalysis(result);
    setAnalysisFeedback(`Quick-wins ${result.cached ? 'carregados do cache' : 'gerados'} para run ${effectiveRunId}.`);
    await loadRunLlmHistory(effectiveRunId);
  } catch (err) {
    setAnalysisFeedback(err.message, 'error');
  } finally {
    els.analyzeDashboardBtn.disabled = false;
  }
}

function getDeepTarget() {
  const manual = (els.deepUrlInput?.value || '').trim();
  if (manual) {
    return { url: manual, strategy: (els.deepStrategy?.value || 'mobile') };
  }
  const selected = els.deepUrlSelect?.value || '';
  if (!selected) return null;
  const [url, strategy] = selected.split('|||');
  return { url, strategy: strategy || 'mobile' };
}

function renderDeepAnalysis(result) {
  if (!result) return;
  const resumo = result.resumo || {};
  const metricas = Array.isArray(result.analise_metricas) ? result.analise_metricas : [];
  const assets = Array.isArray(result.analise_assets) ? result.analise_assets : [];
  const plano = Array.isArray(result.plano_acao) ? result.plano_acao : [];

  els.quickWinsSummary.innerHTML = `
    <div class="analysis-grid">
      <div class="analysis-kpi"><span>URL</span><strong style="font-size:13px">${escapeHtml(resumo.url || '-')}</strong></div>
      <div class="analysis-kpi"><span>Severidade</span><strong>${escapeHtml(resumo.severidade_geral || '-')}</strong></div>
      <div class="analysis-kpi"><span>Métricas analisadas</span><strong>${metricas.length}</strong></div>
      <div class="analysis-kpi"><span>Assets críticos</span><strong>${assets.length}</strong></div>
      ${result?.cached ? `<div class="analysis-kpi"><span>Cache</span><strong style="color:var(--ok)">✓ Sim</strong></div>` : ''}
    </div>
    <p class="small">${escapeHtml(resumo.diagnostico_executivo || '')}</p>
  `;

  const sevMap = countBy([{ severidade: resumo.severidade_geral || 'media' }], (r) => r.severidade);
  const pMap = countBy(plano, (p) => p.prioridade || 'P2');
  const effortMap = countBy(plano, (p) => p.esforco || 'medio');
  els.quickWinsCharts.innerHTML = [
    renderBars('Severidade da URL', sevMap, ['critica', 'alta', 'media', 'baixa']),
    renderBars('Prioridades do plano', pMap, ['P0', 'P1', 'P2']),
    renderBars('Esforço do plano', effortMap, ['baixo', 'medio', 'alto']),
  ].join('');

  const metricsHtml = metricas.length ? `<div class="quickwin-block"><h4>Diagnóstico de métricas</h4><ul>${metricas.map((m) => `<li><strong>${escapeHtml(m.metrica || '-')}:</strong> ${escapeHtml(m.valor || '-')} <span class="detail">${escapeHtml(m.causa_raiz || '')}</span></li>`).join('')}</ul></div>` : '';
  const assetsHtml = assets.length ? `<div class="quickwin-block"><h4>Assets críticos</h4><ul>${assets.slice(0, 12).map((a) => `<li><strong>${escapeHtml(a.tipo || '-')}:</strong> ${escapeHtml(a.asset_url || '-')} <span class="detail">${escapeHtml(a.problema || '')} · ${escapeHtml(a.evidencia || '')}</span><span class="detail">Ação: ${escapeHtml(a.acao_recomendada || '')}</span></li>`).join('')}</ul></div>` : '';
  const planHtml = plano.length ? `<div class="quickwin-block"><h4>Plano de ação</h4><ul>${plano.map((p) => `<li><strong>${escapeHtml(p.prioridade || '-')}</strong> · ${escapeHtml(p.titulo || '-')}<span class="detail">${escapeHtml(p.detalhamento || '')}</span><span class="detail">Impacto: ${escapeHtml(p.impacto_esperado || '-')} · Owner: ${escapeHtml(p.owner || '-')} · Esforço: ${escapeHtml(p.esforco || '-')}</span>${Array.isArray(p.passos) && p.passos.length ? `<span class="detail">Passos: ${escapeHtml(p.passos.join(' · '))}</span>` : ''}${Array.isArray(p.criterio_aceite) && p.criterio_aceite.length ? `<span class="detail">Aceite: ${escapeHtml(p.criterio_aceite.join(' · '))}</span>` : ''}</li>`).join('')}</ul></div>` : '';
  els.quickWinsList.innerHTML = `<article class="quickwin-card">${metricsHtml}${assetsHtml}${planHtml}</article>`;
}

async function loadDeepHistory(runId, url, strategy) {
  if (!els.deepHistoryList) return;
  if (!runId || !url) {
    els.deepHistoryList.innerHTML = '';
    return;
  }
  try {
    const data = await api(`/api/deep-history?runId=${encodeURIComponent(runId)}&url=${encodeURIComponent(url)}&strategy=${encodeURIComponent(strategy || 'mobile')}`);
    const entries = Array.isArray(data.entries) ? data.entries : [];
    if (!entries.length) {
      els.deepHistoryList.innerHTML = '<p class="small">Sem histórico de análise aprofundada para esta URL.</p>';
      return;
    }
    els.deepHistoryList.innerHTML = `<p class="small"><strong>Histórico deep analysis:</strong> ${entries.length} execução(ões).</p>`;
  } catch (_) {
    els.deepHistoryList.innerHTML = '';
  }
}

async function runDeepAnalyze(options = {}) {
  const target = getDeepTarget();
  if (!target?.url) {
    setDeepFeedback('Selecione ou informe uma URL para aprofundar.', 'error');
    return;
  }
  const payload = {
    runId: selectedRunId || null,
    url: target.url,
    strategy: target.strategy || 'mobile',
    force: Boolean(options.force),
  };
  try {
    if (els.deepAnalyzeBtn) els.deepAnalyzeBtn.disabled = true;
    if (els.deepAnalyzeForceBtn) els.deepAnalyzeForceBtn.disabled = true;
    setDeepFeedback(`Executando análise aprofundada de ${target.url}...`);
    let result;
    try {
      result = await api('/api/deep-analyze-url', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    } catch (_) {
      result = await api('/api/deep-analysis', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
    }
    renderDeepAnalysis(result);
    setDeepFeedback(`Análise aprofundada ${result.cached ? 'carregada do cache' : 'gerada'} com sucesso.`);
    await loadDeepHistory(selectedRunId, target.url, target.strategy);
  } catch (err) {
    setDeepFeedback(err.message, 'error');
  } finally {
    if (els.deepAnalyzeBtn) els.deepAnalyzeBtn.disabled = false;
    if (els.deepAnalyzeForceBtn) els.deepAnalyzeForceBtn.disabled = false;
  }
}

els.runBtn.addEventListener('click', startRun);
els.refreshRunsBtn.addEventListener('click', refreshRuns);
els.discoverBtn.addEventListener('click', discoverUrls);
els.selectAllBtn.addEventListener('click', () => setAllDiscovered(true));
els.clearSelectionBtn.addEventListener('click', () => setAllDiscovered(false));
els.addSelectedBtn.addEventListener('click', addSelectedDiscovered);
els.analyzeMockBtn.addEventListener('click', analyzeWithMockLlm);
els.analyzeDashboardBtn.addEventListener('click', () => analyzeMockByRunId(selectedRunId));
els.reanalyzeDashboardBtn.addEventListener('click', () => analyzeMockByRunId(selectedRunId, { force: true }));
if (els.deepAnalyzeBtn) els.deepAnalyzeBtn.addEventListener('click', () => runDeepAnalyze());
if (els.deepAnalyzeForceBtn) els.deepAnalyzeForceBtn.addEventListener('click', () => runDeepAnalyze({ force: true }));

refreshRuns();
renderDiscoveredList();
setSelectedRun(null);
els.analyzeDashboardBtn.disabled = false;
els.reanalyzeDashboardBtn.disabled = false;
