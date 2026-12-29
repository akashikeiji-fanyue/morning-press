// server.mjs · Morning Press on Fly.io
// 把晨报做成一个小小的取报口：早上来取、当天缓存、往期可翻。
import { createServer } from 'node:http';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { createEdition, issueDate } from './index.mjs';

const PORT = Number(process.env.PORT) || 8080;
const TIME_ZONE = process.env.PRESS_TIMEZONE || 'Asia/Tokyo';
const WEATHER_CITY = process.env.PRESS_WEATHER_CITY || 'Tokyo';
const READER_TOKEN = process.env.READER_TOKEN || '';
const DATA_DIR = process.env.PRESS_DATA_DIR || (existsSync('/data') ? '/data/press' : './.morning-press');

let inflight = null;

async function listIssues() {
  try {
    const names = await readdir(DATA_DIR);
    return names.filter(n => /^\d{4}-\d{2}-\d{2}\.json$/.test(n)).map(n => n.slice(0, 10)).sort().reverse();
  } catch { return []; }
}

async function loadIssue(date) {
  try { return JSON.parse(await readFile(`${DATA_DIR}/${date}.json`, 'utf8')); }
  catch { return null; }
}

async function recentSeenUrls(days = 7) {
  const dates = (await listIssues()).slice(0, days);
  const urls = [];
  for (const d of dates) {
    const issue = await loadIssue(d);
    for (const item of issue?.items || []) urls.push(item.url);
  }
  return urls;
}

async function todayPaper() {
  const date = issueDate(Date.now(), TIME_ZONE);
  const cached = await loadIssue(date);
  if (cached) return cached;
  if (!inflight) {
    inflight = (async () => {
      try {
        const seenUrls = await recentSeenUrls();
        const paper = await createEdition({ timeZone: TIME_ZONE, weatherCity: WEATHER_CITY, seenUrls });
        if (paper.items.length) {
          await mkdir(DATA_DIR, { recursive: true });
          await writeFile(`${DATA_DIR}/${paper.issue_date}.json`, JSON.stringify(paper, null, 2));
        }
        return paper;
      } finally { inflight = null; }
    })();
  }
  return inflight;
}

function send(res, status, body, type = 'application/json; charset=utf-8') {
  res.writeHead(status, { 'content-type': type });
  res.end(typeof body === 'string' ? body : JSON.stringify(body, null, 2));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url, 'http://local');
  if (url.pathname === '/health') return send(res, 200, { ok: true });
  if (READER_TOKEN && req.headers.authorization !== `Bearer ${READER_TOKEN}`)
    return send(res, 401, { error: 'unauthorized' });
  try {
    if (url.pathname === '/paper/today') {
      const paper = await todayPaper();
      if (!paper.items.length) return send(res, 503, { error: 'no_stories_yet', meta: paper.meta });
      if (url.searchParams.get('text')) return send(res, 200, paper.rendered_text, 'text/plain; charset=utf-8');
      return send(res, 200, paper);
    }
    const m = url.pathname.match(/^\/paper\/(\d{4}-\d{2}-\d{2})$/);
    if (m) {
      const issue = await loadIssue(m[1]);
      return issue ? send(res, 200, issue) : send(res, 404, { error: 'not_found' });
    }
    if (url.pathname === '/papers') return send(res, 200, { issues: await listIssues() });
    return send(res, 404, { error: 'not_found', routes: ['/health', '/paper/today', '/paper/YYYY-MM-DD', '/papers'] });
  } catch (error) {
    return send(res, 500, { error: 'press_jam', detail: String(error?.message || error) });
  }
});

server.listen(PORT, () => console.log(`Morning Press ready on :${PORT} · ${TIME_ZONE} · ${WEATHER_CITY}`));
