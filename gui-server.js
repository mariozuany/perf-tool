#!/usr/bin/env node

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

const HOST = process.env.PERF_GUI_HOST || '127.0.0.1';
const PORT = Number(process.env.PERF_GUI_PORT || 4173);
const TOOL_ROOT = __dirname;
const GUI_ROOT = path.join(TOOL_ROOT, 'gui');
const OUTPUTS_ROOT = path.join(TOOL_ROOT, 'outputs');
const ENV_PATH = path.join(TOOL_ROOT, '.env');

fs.mkdirSync(OUTPUTS_ROOT, { recursive: true });

function loadDotEnv(filePath) {
  if (!fs.existsSync(filePath)) return;
  const lines = fs.readFileSync(filePath, 'utf-8').split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    const key = line.slice(0, idx).trim();
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (!Object.prototype.hasOwnProperty.call(process.env, key)) {
      process.env[key] = value;
    }
  }
}

loadDotEnv(ENV_PATH);

const OPENROUTER_BASE_URL = process.env.OPENROUTER_BASE_URL || 'https://openrouter.ai/api/v1';
const OPENROUTER_API_KEY = process.env.OPENROUTER_API_KEY || '';
const OPENROUTER_MODEL = process.env.OPENROUTER_MODEL || 'openai/gpt-4o-mini';
const OPENROUTER_HTTP_REFERER = process.env.OPENROUTER_HTTP_REFERER || '';
const OPENROUTER_APP_NAME = process.env.OPENROUTER_APP_NAME || 'Performance Audit Tool';

const jobs = new Map();
let activeJobId = null;

function sendJson(res, statusCode, payload) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(payload));
}

function sendText(res, statusCode, text, type = 'text/plain; charset=utf-8') {
  res.writeHead(statusCode, { 'Content-Type': type });
  res.end(text);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk) => {
      raw += chunk.toString('utf-8');
      if (raw.length > 5 * 1024 * 1024) {
        reject(new Error('Payload muito grande.'));
      }
    });
    req.on('end', () => resolve(raw));
    req.on('error', reject);
  });
}

function sanitizeName(name) {
  const base = (name || 'audit').trim().toLowerCase();
  const cleaned = base.replace(/[^a-z0-9_-]+/g, '-').replace(/^-+|-+$/g, '');
  return cleaned || 'audit';
}

function timestampTag() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}_${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function parseUrls(text) {
  return [...new Set(
    String(text || '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'))
  )];
}

function hashString(str) {
  let h = 0;
  for (let i = 0; i < str.length; i += 1) {
    h = ((h << 5) - h) + str.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h);
}

function mockSeverity(score) {
  if (score < 45) return 'critica';
  if (score < 60) return 'alta';
  if (score < 75) return 'media';
  return 'baixa';
}

function buildMockQuickWinsForUrl(url, strategy = 'mobile') {
  const seed = hashString(`${url}|${strategy}`);
  const score = 35 + (seed % 55);
  const lcp = 2200 + (seed % 18000);
  const cls = Number((((seed % 120) / 100)).toFixed(3));
  const severity = mockSeverity(score);

  const genericProblems = [
    'Excesso de bytes transferidos no carregamento inicial',
    'Imagem/vídeo de destaque com potencial de otimização',
    'CSS/JS não utilizado acima do ideal',
    'Instabilidade visual durante renderização inicial',
  ];
  const urlHints = [];
  if (url.includes('/imoveis')) urlHints.push('Galerias com assets pesados');
  if (url.includes('/blog')) urlHints.push('Listagem com imagens sem responsividade ideal');
  if (url.includes('/contato')) urlHints.push('Scripts de terceiros carregados cedo');
  if (url.endsWith('/')) urlHints.push('Conteúdo acima da dobra pode atrasar LCP');
  const problems = [...urlHints, ...genericProblems].slice(0, 4);

  const quickWins = [
    {
      acao: 'Converter imagens acima da dobra para AVIF/WebP com srcset responsivo',
      impacto_estimado: 'Redução de 20% a 45% no peso inicial e melhora de LCP',
      esforco: 'baixo',
      prioridade: 'P0',
    },
    {
      acao: 'Aplicar lazy-loading em mídia abaixo da dobra e poster em vídeos',
      impacto_estimado: 'Redução de bytes iniciais e menor variação de renderização',
      esforco: 'baixo',
      prioridade: 'P0',
    },
    {
      acao: 'Definir width/height ou aspect-ratio nos componentes de mídia',
      impacto_estimado: 'Queda relevante de CLS em páginas de conteúdo',
      esforco: 'baixo',
      prioridade: 'P1',
    },
    {
      acao: 'Carregar scripts não críticos de forma adiada (defer/async)',
      impacto_estimado: 'Melhora de interatividade e TBT',
      esforco: 'medio',
      prioridade: 'P2',
    },
  ];

  return {
    url,
    strategy,
    score,
    severidade: severity,
    metricas_mock: {
      lcp_ms: lcp,
      cls,
    },
    problemas_principais: problems,
    quick_wins: quickWins,
  };
}

function buildMockLlmAnalysis(urls, strategies) {
  const strategy = Array.isArray(strategies) && strategies.length > 0 ? strategies[0] : 'mobile';
  const rows = urls.map((url) => buildMockQuickWinsForUrl(url, strategy));
  const critical = rows.filter((r) => r.severidade === 'critica').length;
  const high = rows.filter((r) => r.severidade === 'alta').length;

  return {
    generatedAt: new Date().toISOString(),
    isMock: true,
    resumo_geral: {
      total_urls: rows.length,
      criticas: critical,
      altas: high,
      top_3_riscos: [
        'LCP elevado em páginas com mídia pesada',
        'CLS elevado em blocos sem reserva de espaço',
        'Carga inicial acima do necessário para mobile',
      ],
      top_5_quick_wins_globais: [
        'Padronizar compressão e formatos modernos de imagem',
        'Aplicar lazy loading com regras por tipo de página',
        'Atribuir dimensões fixas para mídia em componentes',
        'Adiar scripts não críticos',
        'Criar budget de performance por template',
      ],
    },
    urls: rows,
  };
}

function buildMockLlmAnalysisFromSlimPayload(slimPayload) {
  const reports = Array.isArray(slimPayload?.reports) ? slimPayload.reports : [];
  const rows = reports.map((report) => {
    const url = report.finalUrl || report.requestedUrl || report.url || 'URL não informada';
    const strategy = report.strategy || 'mobile';
    const score = Number.isFinite(report.performanceScore) ? Math.round(report.performanceScore) : 50;
    const lcp = Number.isFinite(report?.metrics?.lcp_ms) ? report.metrics.lcp_ms : (2500 + (hashString(url) % 8000));
    const cls = Number.isFinite(report?.metrics?.cls) ? report.metrics.cls : Number((((hashString(url) % 80) / 100)).toFixed(3));
    const severity = mockSeverity(score);

    const problems = [];
    if (lcp > 8000) problems.push('LCP muito elevado para padrão de navegação web');
    if (cls > 0.25) problems.push('Instabilidade visual acima do recomendado (CLS)');
    if ((report?.diagnostics?.total_mb || 0) > 5) problems.push('Peso total alto para primeira carga');
    if ((report?.opportunities || []).length > 0) {
      const top = report.opportunities[0];
      problems.push(`Oportunidade dominante: ${top.title || top.id}`);
    }
    if (problems.length === 0) problems.push('Há espaço para ajustes incrementais de carregamento crítico');

    return {
      url,
      strategy,
      score,
      severidade: severity,
      metricas_mock: {
        lcp_ms: Math.round(lcp),
        cls: Number(Number(cls).toFixed(3)),
      },
      problemas_principais: problems.slice(0, 4),
      quick_wins: [
        {
          acao: 'Otimizar mídia crítica (formato moderno e variações responsivas)',
          impacto_estimado: 'Melhora de LCP e redução de bytes iniciais',
          esforco: 'baixo',
          prioridade: 'P0',
        },
        {
          acao: 'Reservar espaço de mídia e componentes dinâmicos com aspect-ratio',
          impacto_estimado: 'Redução de CLS e maior estabilidade visual',
          esforco: 'baixo',
          prioridade: 'P1',
        },
        {
          acao: 'Postergar JS não crítico e revisar third-parties',
          impacto_estimado: 'Melhora de TBT/interatividade',
          esforco: 'medio',
          prioridade: 'P2',
        },
      ],
    };
  });

  const critical = rows.filter((r) => r.severidade === 'critica').length;
  const high = rows.filter((r) => r.severidade === 'alta').length;

  return {
    generatedAt: new Date().toISOString(),
    isMock: true,
    source: 'history-run',
    resumo_geral: {
      total_urls: rows.length,
      criticas: critical,
      altas: high,
      top_3_riscos: [
        'LCP elevado nas páginas críticas',
        'CLS acima do aceitável em blocos dinâmicos',
        'Peso inicial alto em páginas de conversão',
      ],
      top_5_quick_wins_globais: [
        'Otimizar imagens e vídeos acima da dobra',
        'Adicionar dimensões/aspect-ratio em mídia',
        'Reduzir JavaScript não essencial',
        'Ajustar estratégia de lazy loading',
        'Aplicar budget por template',
      ],
    },
    urls: rows,
  };
}

function buildLlmInputFromSlimPayload(slimPayload) {
  const reports = Array.isArray(slimPayload?.reports) ? slimPayload.reports : [];
  return reports.map((report) => ({
    url: report.finalUrl || report.requestedUrl || null,
    strategy: report.strategy || null,
    performanceScore: report.performanceScore ?? null,
    metrics: report.metrics || {},
    diagnostics: report.diagnostics || {},
    opportunities: Array.isArray(report.opportunities) ? report.opportunities.slice(0, 6) : [],
    largest_requests: Array.isArray(report.largest_requests) ? report.largest_requests.slice(0, 6) : [],
  }));
}

function buildLlmInputFromUrls(urls, strategies) {
  const strategy = Array.isArray(strategies) && strategies.length > 0 ? strategies[0] : 'mobile';
  return urls.map((url) => ({
    url,
    strategy,
    performanceScore: null,
    metrics: {},
    diagnostics: {},
    opportunities: [],
    largest_requests: [],
  }));
}

function extractJsonFromText(text) {
  if (!text) return null;
  const trimmed = String(text).trim();
  try {
    return JSON.parse(trimmed);
  } catch (_) {
    // continue
  }
  const firstBrace = trimmed.indexOf('{');
  const lastBrace = trimmed.lastIndexOf('}');
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    const candidate = trimmed.slice(firstBrace, lastBrace + 1);
    try {
      return JSON.parse(candidate);
    } catch (_) {
      return null;
    }
  }
  return null;
}

async function callOpenRouterForQuickWins(urlRows) {
  if (!OPENROUTER_API_KEY) {
    throw new Error('OPENROUTER_API_KEY não configurada. Defina no arquivo .env.');
  }
  if (!Array.isArray(urlRows) || urlRows.length === 0) {
    throw new Error('Nenhum dado enviado para análise LLM.');
  }

  const systemPrompt = [
    'Você é um especialista sênior em performance web (Core Web Vitals + Lighthouse).',
    'Retorne SOMENTE JSON válido, sem markdown, sem texto fora do JSON.',
    'As recomendações devem ser altamente acionáveis por URL, evitando generalidades.',
    'Para cada quick win, inclua evidências numéricas dos dados recebidos, passos de implementação e impacto esperado.',
    'Priorize ações por Impacto x Esforço e relacione diretamente com LCP, CLS, TBT e peso total.',
    'Não invente dados inexistentes; quando faltar dado, marque explicitamente.',
  ].join(' ');

  const userPayload = {
    instruction: 'Analise os dados e retorne no formato solicitado.',
    output_schema: {
      resumo_geral: {
        top_3_riscos: ['string'],
        top_5_quick_wins_globais: ['string'],
      },
      urls: [{
        url: 'string',
        strategy: 'string',
        score: 'number|null',
        severidade: 'critica|alta|media|baixa',
        diagnostico_curto: 'string',
        problemas_principais: ['string'],
        evidencias: [{
          metrica: 'string',
          valor: 'string',
          explicacao: 'string',
        }],
        quick_wins: [{
          titulo: 'string',
          acao: 'string',
          por_que: 'string',
          como_implementar: ['string'],
          criterio_aceite: ['string'],
          impacto_estimado: 'string',
          impacto_metricas: {
            lcp_ms: 'string',
            cls: 'string',
            tbt_ms: 'string',
            score: 'string',
          },
          dependencia: 'string|null',
          owner_sugerido: 'frontend|backend|conteudo|devops|seo',
          estimativa: 'string',
          esforco: 'baixo|medio|alto',
          prioridade: 'P0|P1|P2',
        }],
      }],
    },
    constraints: [
      'Use no máximo 5 quick wins por URL.',
      'Pelo menos 2 quick wins devem ser específicos da URL (com evidência concreta).',
      'Não repetir o mesmo texto em todas as URLs.',
      'Ordene quick wins por prioridade e impacto.',
    ],
    urls_data: urlRows,
  };

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
  };
  if (OPENROUTER_HTTP_REFERER) headers['HTTP-Referer'] = OPENROUTER_HTTP_REFERER;
  if (OPENROUTER_APP_NAME) headers['X-Title'] = OPENROUTER_APP_NAME;

  const response = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: OPENROUTER_MODEL,
      temperature: 0.05,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: JSON.stringify(userPayload) },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenRouter falhou (${response.status}): ${errText || 'sem detalhes'}`);
  }

  const raw = await response.json();
  const content = raw?.choices?.[0]?.message?.content || '';
  const parsed = extractJsonFromText(content);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('A resposta da LLM não veio em JSON válido.');
  }

  return {
    generatedAt: new Date().toISOString(),
    isMock: false,
    model: OPENROUTER_MODEL,
    ...parsed,
  };
}

function readSlimPayloadForRun(runId) {
  const safeRunId = String(runId || '').trim();
  if (!safeRunId) throw new Error('runId é obrigatório.');
  if (safeRunId.includes('/') || safeRunId.includes('\\')) throw new Error('runId inválido.');
  const slimPath = path.join(OUTPUTS_ROOT, safeRunId, 'auditoria_consolidada_enxuta.json');
  if (!ensureInside(OUTPUTS_ROOT, slimPath)) throw new Error('runId inválido.');
  if (!fs.existsSync(slimPath)) throw new Error('JSON enxuto não encontrado para este run.');
  const payload = JSON.parse(fs.readFileSync(slimPath, 'utf-8'));
  return payload;
}

function runDirForId(runId) {
  const safeRunId = String(runId || '').trim();
  if (!safeRunId || safeRunId.includes('/') || safeRunId.includes('\\')) throw new Error('runId inválido.');
  const runDir = path.join(OUTPUTS_ROOT, safeRunId);
  if (!ensureInside(OUTPUTS_ROOT, runDir)) throw new Error('runId inválido.');
  return runDir;
}

function llmCachePath(runId) {
  return path.join(runDirForId(runId), 'llm_quickwins_latest.json');
}

function llmHistoryDir(runId) {
  return path.join(runDirForId(runId), 'llm_history');
}

function saveLlmHistory(runId, payload) {
  const historyDir = llmHistoryDir(runId);
  fs.mkdirSync(historyDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const id = `${stamp}_${Math.floor(Math.random() * 100000).toString().padStart(5, '0')}`;
  const historyFile = path.join(historyDir, `${id}.json`);
  fs.writeFileSync(historyFile, JSON.stringify({ id, ...payload }, null, 2));
  fs.writeFileSync(llmCachePath(runId), JSON.stringify({ id, ...payload }, null, 2));
  return { id, historyFile };
}

function readLlmCache(runId) {
  const cacheFile = llmCachePath(runId);
  if (!fs.existsSync(cacheFile)) return null;
  try {
    return JSON.parse(fs.readFileSync(cacheFile, 'utf-8'));
  } catch (_) {
    return null;
  }
}

function listLlmHistory(runId) {
  const dir = llmHistoryDir(runId);
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir)
    .filter((name) => name.endsWith('.json'))
    .sort()
    .reverse()
    .map((name) => {
      const filePath = path.join(dir, name);
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
        return {
          id: raw.id || name.replace(/\.json$/, ''),
          createdAt: raw.createdAt || null,
          model: raw.model || raw.response?.model || null,
          runId,
          file: `/artifacts/${runId}/llm_history/${encodeURIComponent(name)}`,
        };
      } catch (_) {
        return null;
      }
    })
    .filter(Boolean);
}

function readLlmHistoryEntry(runId, entryId) {
  const safeId = String(entryId || '').trim();
  if (!safeId) throw new Error('entryId obrigatório.');
  if (safeId.includes('/') || safeId.includes('\\')) throw new Error('entryId inválido.');
  const filePath = path.join(llmHistoryDir(runId), `${safeId}.json`);
  if (!ensureInside(OUTPUTS_ROOT, filePath)) throw new Error('entryId inválido.');
  if (!fs.existsSync(filePath)) throw new Error('Entrada de histórico não encontrada.');
  return JSON.parse(fs.readFileSync(filePath, 'utf-8'));
}

function normalizeDiscoveredUrl(rawHref, baseUrl) {
  if (!rawHref) return null;
  const href = rawHref.trim();
  if (!href || href.startsWith('#')) return null;
  if (href.startsWith('mailto:') || href.startsWith('tel:') || href.startsWith('javascript:')) return null;
  try {
    const url = new URL(href, baseUrl);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    url.hash = '';
    url.search = '';
    const normalized = url.toString();
    return normalized.endsWith('/') ? normalized : `${normalized}/`;
  } catch (_) {
    return null;
  }
}

function isContentLikeUrl(candidateUrl) {
  let parsed;
  try {
    parsed = new URL(candidateUrl);
  } catch (_) {
    return false;
  }

  const pathName = parsed.pathname.toLowerCase();

  // Ignore endpoints and technical paths that are not content pages.
  const blockedPrefixes = [
    '/static/',
    '/assets/',
    '/media/',
    '/api/',
    '/admin/',
  ];
  if (blockedPrefixes.some((prefix) => pathName.startsWith(prefix))) return false;

  // Ignore common file extensions for assets and downloads.
  const blockedExtensions = [
    '.css', '.js', '.mjs', '.map',
    '.png', '.jpg', '.jpeg', '.gif', '.webp', '.avif', '.svg', '.ico',
    '.mp4', '.webm', '.mov', '.avi', '.m4v',
    '.mp3', '.wav', '.ogg',
    '.pdf', '.doc', '.docx', '.xls', '.xlsx', '.zip', '.rar', '.7z', '.xml',
    '.woff', '.woff2', '.ttf', '.eot',
  ];
  if (blockedExtensions.some((ext) => pathName.endsWith(ext))) return false;

  // Allow root and "directory-like" routes.
  if (pathName === '/' || pathName.endsWith('/')) return true;

  // Allow common page extensions when present.
  const allowedPageExtensions = ['.html', '.htm', '.php', '.asp', '.aspx'];
  if (allowedPageExtensions.some((ext) => pathName.endsWith(ext))) return true;

  // For extensionless paths (e.g. /sobre), treat as content page.
  const lastSegment = pathName.split('/').filter(Boolean).pop() || '';
  return !lastSegment.includes('.');
}

function extractLinksFromHtml(html, baseUrl, limit) {
  const links = [];
  const seen = new Set();
  const regex = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let match;
  const base = new URL(baseUrl);

  while ((match = regex.exec(html)) !== null) {
    const href = match[1] || match[2] || match[3] || '';
    const absolute = normalizeDiscoveredUrl(href, baseUrl);
    if (!absolute) continue;
    let parsed;
    try {
      parsed = new URL(absolute);
    } catch (_) {
      continue;
    }
    if (parsed.origin !== base.origin) continue;
    const normalized = parsed.toString();
    if (!isContentLikeUrl(normalized)) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    links.push(normalized);
    if (links.length >= limit) break;
  }

  return links;
}

async function fetchText(url) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const response = await fetch(url, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/145 Safari/537.36',
        'Accept': 'text/html,application/xml,text/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!response.ok) throw new Error(`Falha ao carregar ${url} (${response.status}).`);
    return { url: response.url || url, text: await response.text() };
  } finally {
    clearTimeout(timeout);
  }
}

async function discoverUrlsFromHome(homeUrl, limit) {
  try {
    const page = await fetchText(homeUrl);
    const discoveredSet = new Set();
    const discovered = [];

    const addUrl = (url) => {
      if (!url || discoveredSet.has(url)) return;
      discoveredSet.add(url);
      discovered.push(url);
    };

    addUrl(normalizeDiscoveredUrl(page.url, page.url));
    extractLinksFromHtml(page.text, page.url || homeUrl, limit).forEach(addUrl);

    const trimmed = discovered.slice(0, limit);
    return {
      sourceUrl: page.url || homeUrl,
      totalFound: trimmed.length,
      urls: trimmed,
    };
  } catch (err) {
    if (err.name === 'AbortError') throw new Error('Timeout ao buscar URL inicial.');
    throw err;
  }
}

function ensureInside(baseDir, targetPath) {
  const relative = path.relative(baseDir, targetPath);
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

function listRuns() {
  const dirs = fs
    .readdirSync(OUTPUTS_ROOT, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
    .reverse();

  return dirs.slice(0, 50).map((name) => {
    const dir = path.join(OUTPUTS_ROOT, name);
    const manifestPath = path.join(dir, 'manifest.json');
    const slimPath = path.join(dir, 'auditoria_consolidada_enxuta.json');
    const dashboardPath = path.join(dir, 'dashboard.html');

    let generatedAt = null;
    let totalRuns = null;
    if (fs.existsSync(manifestPath)) {
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf-8'));
        generatedAt = manifest.generatedAt || null;
        totalRuns = Array.isArray(manifest.runs) ? manifest.runs.length : null;
      } catch (_) {
        // ignore malformed manifest
      }
    }

    const running = activeJobId === name && jobs.get(name)?.status === 'running';
    const status = running ? 'running' : (fs.existsSync(dashboardPath) ? 'completed' : 'pending');

    return {
      id: name,
      status,
      generatedAt,
      totalRuns,
      hasSlim: fs.existsSync(slimPath),
      hasDashboard: fs.existsSync(dashboardPath),
      paths: {
        dir: `/artifacts/${name}/`,
        manifest: fs.existsSync(manifestPath) ? `/artifacts/${name}/manifest.json` : null,
        slim: fs.existsSync(slimPath) ? `/artifacts/${name}/auditoria_consolidada_enxuta.json` : null,
        dashboard: fs.existsSync(dashboardPath) ? `/artifacts/${name}/dashboard.html` : null,
      },
    };
  });
}

function runCommand(job, command, args) {
  return new Promise((resolve, reject) => {
    job.logs.push(`$ ${command} ${args.join(' ')}`);
    const child = spawn(command, args, {
      cwd: TOOL_ROOT,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    child.stdout.on('data', (chunk) => {
      const msg = chunk.toString('utf-8');
      job.logs.push(msg.trimEnd());
    });

    child.stderr.on('data', (chunk) => {
      const msg = chunk.toString('utf-8');
      job.logs.push(msg.trimEnd());
    });

    child.on('error', (err) => reject(err));
    child.on('close', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`Comando falhou com codigo ${code}: ${command}`));
    });
  });
}

function spawnCommand(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd || TOOL_ROOT,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf-8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf-8'); });
    child.on('error', reject);
    child.on('close', (code) => {
      if (code === 0) resolve({ stdout, stderr });
      else reject(new Error(`Comando falhou (${code}): ${command} ${args.join(' ')}\n${stderr || stdout}`));
    });
  });
}

function slugifyUrl(url) {
  return String(url || '')
    .replace(/^https?:\/\//, '')
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 120) || 'url';
}

async function runLighthouseForDeep(url, strategy, outputDir) {
  fs.mkdirSync(outputDir, { recursive: true });
  const outFile = path.join(outputDir, `deep_audit_${strategy}_${slugifyUrl(url)}.json`);
  const args = [
    'lighthouse',
    url,
    '--output=json',
    `--output-path=${outFile}`,
    '--only-categories=performance',
    '--chrome-flags=--headless=new --no-sandbox',
    '--throttling-method=simulate',
    '--quiet',
  ];
  if (strategy === 'desktop') args.push('--preset=desktop');
  else args.push('--emulated-form-factor=mobile');
  await spawnCommand('npx', args);
  const report = JSON.parse(fs.readFileSync(outFile, 'utf-8'));
  return { report, outFile };
}

function estimateMinified(text) {
  if (!text) return null;
  const lines = text.split('\n');
  const longLines = lines.filter((l) => l.length > 200).length;
  const ratio = lines.length ? longLines / lines.length : 0;
  return ratio > 0.3;
}

async function fetchAssetSample(assetUrl, maxChars = 120000) {
  try {
    const response = await fetch(assetUrl, {
      method: 'GET',
      redirect: 'follow',
      headers: { 'User-Agent': 'perf-audit-tool-deep/1.0', 'Accept': '*/*' },
    });
    if (!response.ok) return { ok: false, status: response.status, sample: null };
    const text = await response.text();
    const sample = text.slice(0, maxChars);
    return {
      ok: true,
      status: response.status,
      sample,
      sampleChars: sample.length,
      approxLines: sample.split('\n').length,
      minifiedLikely: estimateMinified(sample),
      hasSourceMapComment: /sourceMappingURL=/i.test(sample),
    };
  } catch (err) {
    return { ok: false, error: err.message, sample: null };
  }
}

function normalizeAssetUrl(assetUrl, pageUrl) {
  try {
    return new URL(assetUrl, pageUrl).toString();
  } catch (_) {
    return null;
  }
}

async function buildDeepBundle(url, strategy, report) {
  const audits = report?.audits || {};
  const requests = audits['network-requests']?.details?.items || [];
  const opportunities = Object.entries(audits)
    .filter(([, v]) => v?.details?.type === 'opportunity')
    .map(([id, v]) => ({
      id,
      title: v.title || id,
      savings_ms: v.details.overallSavingsMs || 0,
      savings_bytes: v.details.overallSavingsBytes || 0,
    }))
    .sort((a, b) => (b.savings_ms - a.savings_ms) || (b.savings_bytes - a.savings_bytes))
    .slice(0, 8);

  const vitalAssets = requests
    .filter((r) => ['Stylesheet', 'Script'].includes(r.resourceType))
    .sort((a, b) => (b.transferSize || 0) - (a.transferSize || 0))
    .slice(0, 10)
    .map((r) => ({
      url: normalizeAssetUrl(r.url, url),
      resourceType: r.resourceType,
      transferSize: r.transferSize || 0,
      protocol: r.protocol || null,
      statusCode: r.statusCode || null,
      mimeType: r.mimeType || null,
    }))
    .filter((r) => !!r.url);

  const assetsWithSample = [];
  for (const asset of vitalAssets) {
    // eslint-disable-next-line no-await-in-loop
    const sampleInfo = await fetchAssetSample(asset.url, 120000);
    assetsWithSample.push({
      ...asset,
      sampleInfo: {
        ok: sampleInfo.ok,
        status: sampleInfo.status || null,
        sampleChars: sampleInfo.sampleChars || 0,
        approxLines: sampleInfo.approxLines || 0,
        minifiedLikely: sampleInfo.minifiedLikely ?? null,
        hasSourceMapComment: sampleInfo.hasSourceMapComment ?? null,
        error: sampleInfo.error || null,
      },
      sample: sampleInfo.sample || null,
    });
  }

  return {
    url,
    strategy,
    collectedAt: new Date().toISOString(),
    lighthouse: {
      fetchTime: report.fetchTime || null,
      performanceScore: report?.categories?.performance?.score != null ? Math.round(report.categories.performance.score * 100) : null,
      metrics: {
        fcp_ms: audits['first-contentful-paint']?.numericValue ?? null,
        lcp_ms: audits['largest-contentful-paint']?.numericValue ?? null,
        inp_ms: audits['interaction-to-next-paint']?.numericValue ?? null,
        tbt_ms: audits['total-blocking-time']?.numericValue ?? null,
        cls: audits['cumulative-layout-shift']?.numericValue ?? null,
        tti_ms: audits['interactive']?.numericValue ?? null,
      },
      diagnostics: {
        total_byte_weight: audits['total-byte-weight']?.numericValue ?? null,
        network_requests: requests.length,
        mainthread_work_ms: audits['mainthread-work-breakdown']?.numericValue ?? null,
        server_response_time_ms: audits['server-response-time']?.numericValue ?? null,
      },
      opportunities,
    },
    vital_assets: assetsWithSample.map((a) => ({
      ...a,
      // Avoid giant payload to LLM: keep only head sample
      sample: a.sample ? a.sample.slice(0, 15000) : null,
    })),
  };
}

async function callOpenRouterForDeepAnalysis(bundle) {
  if (!OPENROUTER_API_KEY) {
    throw new Error('OPENROUTER_API_KEY não configurada. Defina no arquivo .env.');
  }

  const systemPrompt = [
    'Você é um especialista sênior em performance web e engenharia front-end.',
    'Analise bundle técnico de uma URL (métricas + assets críticos CSS/JS + amostras de código).',
    'Retorne SOMENTE JSON válido sem markdown.',
    'Seja extremamente acionável: diagnóstico profundo por arquivo e por métrica.',
  ].join(' ');

  const userPayload = {
    instruction: 'Faça diagnóstico aprofundado da URL e proponha quick wins acionáveis com foco técnico.',
    output_schema: {
      resumo: {
        url: 'string',
        severidade_geral: 'critica|alta|media|baixa',
        diagnostico_executivo: 'string',
      },
      analise_metricas: [{
        metrica: 'LCP|CLS|INP|TBT|TTI|FCP|BYTE_WEIGHT',
        valor: 'string',
        causa_raiz: 'string',
      }],
      analise_assets: [{
        asset_url: 'string',
        tipo: 'Script|Stylesheet|Outro',
        problema: 'string',
        evidencia: 'string',
        acao_recomendada: 'string',
      }],
      plano_acao: [{
        prioridade: 'P0|P1|P2',
        titulo: 'string',
        detalhamento: 'string',
        passos: ['string'],
        criterio_aceite: ['string'],
        impacto_esperado: 'string',
        owner: 'frontend|backend|conteudo|devops|seo',
        esforco: 'baixo|medio|alto',
      }],
    },
    bundle,
  };

  const headers = {
    'Content-Type': 'application/json',
    'Authorization': `Bearer ${OPENROUTER_API_KEY}`,
  };
  if (OPENROUTER_HTTP_REFERER) headers['HTTP-Referer'] = OPENROUTER_HTTP_REFERER;
  if (OPENROUTER_APP_NAME) headers['X-Title'] = OPENROUTER_APP_NAME;

  const response = await fetch(`${OPENROUTER_BASE_URL}/chat/completions`, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: OPENROUTER_MODEL,
      temperature: 0.05,
      response_format: { type: 'json_object' },
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: JSON.stringify(userPayload) },
      ],
    }),
  });

  if (!response.ok) {
    const errText = await response.text().catch(() => '');
    throw new Error(`OpenRouter falhou (${response.status}): ${errText || 'sem detalhes'}`);
  }
  const raw = await response.json();
  const content = raw?.choices?.[0]?.message?.content || '';
  const parsed = extractJsonFromText(content);
  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Resposta LLM inválida para análise aprofundada.');
  }
  return {
    generatedAt: new Date().toISOString(),
    model: OPENROUTER_MODEL,
    ...parsed,
  };
}

function deepStoreDirs(runId, url, strategy) {
  const key = `${slugifyUrl(url)}__${strategy}`;
  const base = runId
    ? path.join(runDirForId(runId), 'deep_analysis')
    : path.join(OUTPUTS_ROOT, 'deep_analysis', 'ad_hoc');
  const itemDir = path.join(base, key);
  return {
    key,
    itemDir,
    latestPath: path.join(itemDir, 'latest.json'),
    historyDir: path.join(itemDir, 'history'),
  };
}

function readDeepLatest(runId, url, strategy) {
  const paths = deepStoreDirs(runId, url, strategy);
  if (!fs.existsSync(paths.latestPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(paths.latestPath, 'utf-8'));
  } catch (_) {
    return null;
  }
}

function saveDeepHistory(runId, url, strategy, payload) {
  const paths = deepStoreDirs(runId, url, strategy);
  fs.mkdirSync(paths.historyDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const id = `${stamp}_${Math.floor(Math.random() * 100000).toString().padStart(5, '0')}`;
  const entry = { id, ...payload };
  fs.writeFileSync(path.join(paths.historyDir, `${id}.json`), JSON.stringify(entry, null, 2));
  fs.writeFileSync(paths.latestPath, JSON.stringify(entry, null, 2));
  return { id, paths };
}

async function startJob(input) {
  const urls = parseUrls(input.urlsText);
  if (urls.length === 0) throw new Error('Informe pelo menos uma URL valida.');

  const strategies = Array.isArray(input.strategies)
    ? input.strategies.filter((v) => v === 'mobile' || v === 'desktop')
    : ['mobile', 'desktop'];

  if (strategies.length === 0) throw new Error('Selecione ao menos uma estrategia (mobile/desktop).');

  const jobId = `${timestampTag()}_${sanitizeName(input.projectName)}`;
  const outDir = path.join(OUTPUTS_ROOT, jobId);
  fs.mkdirSync(outDir, { recursive: true });

  const urlsPath = path.join(outDir, 'urls.txt');
  fs.writeFileSync(urlsPath, `${urls.join('\n')}\n`, 'utf-8');

  const job = {
    id: jobId,
    status: 'running',
    createdAt: new Date().toISOString(),
    finishedAt: null,
    projectName: input.projectName || '',
    urls,
    strategies,
    outDir,
    logs: [`Job ${jobId} iniciado.`],
    error: null,
    outputs: null,
  };

  jobs.set(jobId, job);
  activeJobId = jobId;

  const runArgs = [
    path.join(TOOL_ROOT, 'run-audit.js'),
    '--urls-file',
    urlsPath,
    '--out-dir',
    outDir,
    '--strategies',
    strategies.join(','),
    '--quiet',
  ];

  const buildArgs = [
    path.join(TOOL_ROOT, 'build-report.js'),
    '--input-dir',
    outDir,
    '--output-dir',
    outDir,
  ];

  (async () => {
    try {
      await runCommand(job, 'node', runArgs);
      await runCommand(job, 'node', buildArgs);
      job.status = 'completed';
      job.finishedAt = new Date().toISOString();
      job.outputs = {
        dir: `/artifacts/${jobId}/`,
        manifest: `/artifacts/${jobId}/manifest.json`,
        full: `/artifacts/${jobId}/auditoria_consolidada.json`,
        slim: `/artifacts/${jobId}/auditoria_consolidada_enxuta.json`,
        dashboard: `/artifacts/${jobId}/dashboard.html`,
      };
      job.logs.push('Job finalizado com sucesso.');
    } catch (err) {
      job.status = 'failed';
      job.finishedAt = new Date().toISOString();
      job.error = err.message;
      job.logs.push(`Erro: ${err.message}`);
    } finally {
      activeJobId = null;
    }
  })();

  return job;
}

function serveFile(res, filePath) {
  if (!fs.existsSync(filePath)) {
    sendText(res, 404, 'Not found');
    return;
  }
  const ext = path.extname(filePath).toLowerCase();
  const types = {
    '.html': 'text/html; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.json': 'application/json; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
  };
  const contentType = types[ext] || 'application/octet-stream';
  res.writeHead(200, { 'Content-Type': contentType, 'Cache-Control': 'no-store' });
  fs.createReadStream(filePath).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);

  if (req.method === 'GET' && url.pathname === '/') {
    return serveFile(res, path.join(GUI_ROOT, 'index.html'));
  }
  if (req.method === 'GET' && url.pathname === '/app.js') {
    return serveFile(res, path.join(GUI_ROOT, 'app.js'));
  }
  if (req.method === 'GET' && url.pathname === '/styles.css') {
    return serveFile(res, path.join(GUI_ROOT, 'styles.css'));
  }

  if (req.method === 'GET' && url.pathname === '/api/health') {
    return sendJson(res, 200, { ok: true, activeJobId, llmConfigured: Boolean(OPENROUTER_API_KEY) });
  }

  if (req.method === 'GET' && url.pathname === '/api/runs') {
    return sendJson(res, 200, { runs: listRuns(), activeJobId });
  }

  const isRunUrlsPath = ['/api/run-urls', '/api/run-urls/', '/api/urls-by-run'].includes(url.pathname);
  if (req.method === 'GET' && isRunUrlsPath) {
    try {
      const runId = String(url.searchParams.get('runId') || '').trim();
      if (!runId) return sendJson(res, 400, { error: 'Informe runId.' });
      const slim = readSlimPayloadForRun(runId);
      const reports = Array.isArray(slim?.reports) ? slim.reports : [];
      const urls = [...new Set(reports
        .map((r) => ({ url: r.finalUrl || r.requestedUrl || null, strategy: r.strategy || 'mobile' }))
        .filter((r) => !!r.url)
        .map((r) => `${r.url}|||${r.strategy}`))]
        .map((x) => {
          const [u, s] = x.split('|||');
          return { url: u, strategy: s || 'mobile' };
        });
      return sendJson(res, 200, { runId, urls });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/run') {
    if (activeJobId) {
      return sendJson(res, 409, { error: `Ja existe um job em andamento (${activeJobId}).` });
    }
    try {
      const raw = await readBody(req);
      const payload = raw ? JSON.parse(raw) : {};
      const job = await startJob(payload);
      return sendJson(res, 202, { jobId: job.id, status: job.status });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const isDiscoverPath = url.pathname === '/api/discover' || url.pathname === '/api/discover/';
  if ((req.method === 'POST' || req.method === 'GET') && isDiscoverPath) {
    try {
      let payload = {};
      if (req.method === 'POST') {
        const raw = await readBody(req);
        payload = raw ? JSON.parse(raw) : {};
      } else {
        payload = {
          homeUrl: url.searchParams.get('homeUrl') || '',
          limit: url.searchParams.get('limit') || 60,
        };
      }
      const homeUrl = String(payload.homeUrl || '').trim();
      const limit = Math.max(1, Math.min(500, Number(payload.limit) || 60));
      if (!homeUrl) return sendJson(res, 400, { error: 'Informe a URL inicial.' });
      let parsed;
      try {
        parsed = new URL(homeUrl);
      } catch (_) {
        return sendJson(res, 400, { error: 'URL inicial invalida.' });
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        return sendJson(res, 400, { error: 'Use URL http(s).' });
      }
      const result = await discoverUrlsFromHome(parsed.toString(), limit);
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'POST' && url.pathname === '/api/mock-llm-analyze') {
    try {
      const raw = await readBody(req);
      const payload = raw ? JSON.parse(raw) : {};
      const urls = Array.isArray(payload.urls) ? payload.urls.map((v) => String(v).trim()).filter(Boolean) : [];
      const strategies = Array.isArray(payload.strategies) ? payload.strategies : [];
      if (urls.length === 0) return sendJson(res, 400, { error: 'Nenhuma URL enviada para análise.' });
      return sendJson(res, 200, buildMockLlmAnalysis(urls, strategies));
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const isLlmAnalyzePath = [
    '/api/llm-analyze',
    '/api/llm-analyze/',
  ].includes(url.pathname);
  if (req.method === 'POST' && isLlmAnalyzePath) {
    try {
      const raw = await readBody(req);
      const payload = raw ? JSON.parse(raw) : {};
      const urls = Array.isArray(payload.urls) ? payload.urls.map((v) => String(v).trim()).filter(Boolean) : [];
      const strategies = Array.isArray(payload.strategies) ? payload.strategies : [];
      if (urls.length === 0) return sendJson(res, 400, { error: 'Nenhuma URL enviada para análise.' });
      const llmInput = buildLlmInputFromUrls(urls, strategies);
      const result = await callOpenRouterForQuickWins(llmInput);
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const isLlmAnalyzeRunPath = [
    '/api/llm-analyze-run',
    '/api/llm-analyze-run/',
  ].includes(url.pathname);
  if ((req.method === 'POST' || req.method === 'GET') && isLlmAnalyzeRunPath) {
    try {
      let payload = {};
      if (req.method === 'POST') {
        const raw = await readBody(req);
        payload = raw ? JSON.parse(raw) : {};
      } else {
        payload = {
          runId: url.searchParams.get('runId') || '',
          force: url.searchParams.get('force') === 'true',
        };
      }
      const runId = String(payload.runId || '').trim();
      const force = Boolean(payload.force);
      if (!runId) return sendJson(res, 400, { error: 'Informe o runId.' });
      if (!force) {
        const cached = readLlmCache(runId);
        if (cached?.response) {
          return sendJson(res, 200, {
            ...cached.response,
            runId,
            cached: true,
            cachedAt: cached.createdAt || null,
          });
        }
      }
      const slimPayload = readSlimPayloadForRun(runId);
      const llmInput = buildLlmInputFromSlimPayload(slimPayload);
      const result = await callOpenRouterForQuickWins(llmInput);
      result.runId = runId;
      saveLlmHistory(runId, {
        runId,
        createdAt: new Date().toISOString(),
        model: result.model || OPENROUTER_MODEL,
        request: {
          rows: llmInput,
          mode: 'run',
        },
        response: result,
      });
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const isDeepAnalyzePath = [
    '/api/deep-analyze-url',
    '/api/deep-analyze-url/',
    '/api/deep-analysis-url',
    '/api/deep-analysis',
  ].includes(url.pathname);
  if ((req.method === 'POST' || req.method === 'GET') && isDeepAnalyzePath) {
    try {
      let payload = {};
      if (req.method === 'POST') {
        const raw = await readBody(req);
        payload = raw ? JSON.parse(raw) : {};
      } else {
        payload = {
          runId: url.searchParams.get('runId') || '',
          url: url.searchParams.get('url') || '',
          strategy: url.searchParams.get('strategy') || 'mobile',
          force: url.searchParams.get('force') === 'true',
        };
      }
      const runId = String(payload.runId || '').trim() || null;
      const force = Boolean(payload.force);
      const urlToAnalyze = String(payload.url || '').trim();
      const strategy = ['mobile', 'desktop'].includes(payload.strategy) ? payload.strategy : 'mobile';
      if (!urlToAnalyze) return sendJson(res, 400, { error: 'Informe URL para aprofundar.' });

      if (!force) {
        const cached = readDeepLatest(runId, urlToAnalyze, strategy);
        if (cached?.llmResponse) {
          return sendJson(res, 200, { ...cached.llmResponse, cached: true, cachedAt: cached.createdAt || null });
        }
      }

      const tempBase = runId ? runDirForId(runId) : path.join(OUTPUTS_ROOT, 'deep_analysis', 'ad_hoc');
      const { report, outFile } = await runLighthouseForDeep(urlToAnalyze, strategy, path.join(tempBase, 'deep_tmp'));
      const deepBundle = await buildDeepBundle(urlToAnalyze, strategy, report);
      const llmResponse = await callOpenRouterForDeepAnalysis(deepBundle);

      saveDeepHistory(runId, urlToAnalyze, strategy, {
        runId,
        url: urlToAnalyze,
        strategy,
        createdAt: new Date().toISOString(),
        sourceAuditFile: outFile,
        deepBundle,
        llmResponse,
      });

      return sendJson(res, 200, llmResponse);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/deep-history') {
    try {
      const runId = String(url.searchParams.get('runId') || '').trim() || null;
      const targetUrl = String(url.searchParams.get('url') || '').trim();
      const strategy = String(url.searchParams.get('strategy') || 'mobile');
      if (!targetUrl) return sendJson(res, 400, { error: 'Informe url.' });
      const paths = deepStoreDirs(runId, targetUrl, strategy);
      if (!fs.existsSync(paths.historyDir)) return sendJson(res, 200, { entries: [] });
      const entries = fs.readdirSync(paths.historyDir)
        .filter((n) => n.endsWith('.json'))
        .sort()
        .reverse()
        .map((n) => {
          const p = path.join(paths.historyDir, n);
          try {
            const e = JSON.parse(fs.readFileSync(p, 'utf-8'));
            return { id: e.id || n.replace(/\.json$/, ''), createdAt: e.createdAt || null, model: e.llmResponse?.model || null };
          } catch (_) {
            return null;
          }
        })
        .filter(Boolean);
      return sendJson(res, 200, { entries });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/llm-history-run') {
    try {
      const runId = String(url.searchParams.get('runId') || '').trim();
      if (!runId) return sendJson(res, 400, { error: 'Informe o runId.' });
      return sendJson(res, 200, { runId, entries: listLlmHistory(runId) });
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && url.pathname === '/api/llm-history-entry') {
    try {
      const runId = String(url.searchParams.get('runId') || '').trim();
      const entryId = String(url.searchParams.get('entryId') || '').trim();
      if (!runId || !entryId) return sendJson(res, 400, { error: 'Informe runId e entryId.' });
      const entry = readLlmHistoryEntry(runId, entryId);
      return sendJson(res, 200, entry);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  const isMockAnalyzeRunPath = [
    '/api/mock-llm-analyze-run',
    '/api/mock-llm-analyze-run/',
    '/api/quick-wins-mock',
    '/api/quick-wins-mock/',
  ].includes(url.pathname);
  if ((req.method === 'POST' || req.method === 'GET') && isMockAnalyzeRunPath) {
    try {
      let payload = {};
      if (req.method === 'POST') {
        const raw = await readBody(req);
        payload = raw ? JSON.parse(raw) : {};
      } else {
        payload = { runId: url.searchParams.get('runId') || '' };
      }
      const runId = String(payload.runId || '').trim();
      if (!runId) return sendJson(res, 400, { error: 'Informe o runId.' });
      const slimPayload = readSlimPayloadForRun(runId);
      const result = buildMockLlmAnalysisFromSlimPayload(slimPayload);
      result.runId = runId;
      return sendJson(res, 200, result);
    } catch (err) {
      return sendJson(res, 400, { error: err.message });
    }
  }

  if (req.method === 'GET' && url.pathname.startsWith('/api/jobs/')) {
    const jobId = url.pathname.replace('/api/jobs/', '');
    const job = jobs.get(jobId);
    if (!job) return sendJson(res, 404, { error: 'Job nao encontrado.' });
    return sendJson(res, 200, {
      id: job.id,
      status: job.status,
      createdAt: job.createdAt,
      finishedAt: job.finishedAt,
      projectName: job.projectName,
      urls: job.urls,
      strategies: job.strategies,
      error: job.error,
      outputs: job.outputs,
      logs: job.logs.slice(-500),
    });
  }

  if (req.method === 'GET' && url.pathname.startsWith('/artifacts/')) {
    const rel = decodeURIComponent(url.pathname.replace('/artifacts/', ''));
    const target = path.join(OUTPUTS_ROOT, rel);
    if (!ensureInside(OUTPUTS_ROOT, target) && target !== OUTPUTS_ROOT) {
      return sendText(res, 403, 'Forbidden');
    }

    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) {
      const entries = fs.readdirSync(target).sort();
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>Artifacts</title></head><body><h1>${rel}</h1><ul>${entries
        .map((name) => `<li><a href="${encodeURIComponent(name)}">${name}</a></li>`)
        .join('')}</ul></body></html>`;
      return sendText(res, 200, html, 'text/html; charset=utf-8');
    }

    return serveFile(res, target);
  }

  sendText(res, 404, 'Not found');
});

server.listen(PORT, HOST, () => {
  console.log(`Performance Audit GUI em http://${HOST}:${PORT}`);
  console.log('Pressione Ctrl+C para encerrar.');
});
