// 허용 앱 / 허용 사이트 목록을 저장하고 관리하는 Worker
// - GET /                : 관리 페이지 (HTML)
// - GET /api/allowlist   : 목록 조회 (Bearer 토큰 필요)
// - PUT /api/allowlist   : 목록 저장 (Bearer 토큰 필요)

const KEY = 'allowlist';
const MAX_ITEMS = 200;

const APP_RE = /^(?:[A-Za-z]:\\|%[A-Za-z]+%\\)[^<>"|?*]+\.exe$/i; // 예: C:\Program Files\...\chrome.exe
const DOMAIN_RE = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' },
  });
}

function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function authorized(request, env) {
  const header = request.headers.get('authorization') || '';
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : '';
  return Boolean(env.ADMIN_TOKEN) && safeEqual(token, env.ADMIN_TOKEN);
}

// 도메인 입력을 정리: "https://www.Example.com/path" -> "www.example.com"
function normalizeSite(raw) {
  let s = String(raw).trim().toLowerCase();
  s = s.replace(/^[a-z]+:\/\//, '').split('/')[0].split(':')[0];
  return s;
}

function normalize(body) {
  if (!body || !Array.isArray(body.apps) || !Array.isArray(body.sites)) {
    return { error: 'apps와 sites는 배열이어야 합니다.' };
  }
  if (body.apps.length > MAX_ITEMS || body.sites.length > MAX_ITEMS) {
    return { error: `항목은 각각 최대 ${MAX_ITEMS}개까지 가능합니다.` };
  }

  const apps = [];
  for (const raw of body.apps) {
    const app = String(raw).trim();
    if (!app) continue;
    if (!APP_RE.test(app)) return { error: `실행 파일 전체 경로(.exe)가 아닙니다: ${app}` };
    if (!apps.includes(app)) apps.push(app);
  }

  const sites = [];
  for (const raw of body.sites) {
    const site = normalizeSite(raw);
    if (!site) continue;
    if (!DOMAIN_RE.test(site)) return { error: `도메인 형식이 올바르지 않습니다: ${site}` };
    if (!sites.includes(site)) sites.push(site);
  }

  return { value: { apps, sites, updatedAt: new Date().toISOString() } };
}

const PAGE = `<!doctype html>
<html lang="ko">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>허용 목록 관리</title>
<style>
  :root { --bg:#f7f7f5; --fg:#1d1d1b; --muted:#6b6b66; --card:#fff; --line:#d9d9d4; --accent:#2b6cb0; }
  @media (prefers-color-scheme: dark) {
    :root { --bg:#161614; --fg:#ececE8; --muted:#9a9a93; --card:#1f1f1c; --line:#3a3a35; --accent:#6aa6e8; }
  }
  body { margin:0; background:var(--bg); color:var(--fg); font:15px/1.5 system-ui, sans-serif; }
  main { max-width:720px; margin:0 auto; padding:16px; }
  h1 { font-size:20px; }
  .card { background:var(--card); border:1px solid var(--line); border-radius:10px; padding:14px; margin-bottom:14px; }
  label { display:block; font-weight:600; margin:8px 0 4px; }
  textarea, input { width:100%; box-sizing:border-box; font:14px/1.4 ui-monospace, monospace; color:var(--fg);
    background:var(--bg); border:1px solid var(--line); border-radius:6px; padding:8px; }
  textarea { min-height:140px; }
  .row { display:flex; gap:8px; flex-wrap:wrap; margin-top:12px; }
  button { font:600 14px system-ui; color:#fff; background:var(--accent); border:0; border-radius:6px; padding:9px 16px; cursor:pointer; }
  button.ghost { background:transparent; color:var(--accent); border:1px solid var(--accent); }
  #status { color:var(--muted); margin-top:10px; min-height:1.4em; }
  .hint { color:var(--muted); font-size:13px; }
</style>
</head>
<body>
<main>
  <h1>허용 앱 · 허용 사이트 관리</h1>

  <div class="card">
    <label for="token">관리자 토큰</label>
    <input id="token" type="password" autocomplete="off" placeholder="ADMIN_TOKEN 값 입력">
    <div class="row">
      <button class="ghost" id="load">불러오기</button>
    </div>
  </div>

  <div class="card">
    <label for="apps">허용 앱 (한 줄에 하나, 실행 파일 전체 경로)</label>
    <textarea id="apps" spellcheck="false" placeholder="C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"></textarea>
    <p class="hint">예: %ProgramFiles%\\Microsoft Office\\root\\Office16\\WINWORD.EXE</p>

    <label for="sites">허용 사이트 (한 줄에 하나, 도메인)</label>
    <textarea id="sites" spellcheck="false" placeholder="example.com&#10;www.example.com"></textarea>
    <p class="hint">하위 도메인은 따로 적어야 합니다. https:// 와 경로는 자동으로 제거됩니다.</p>

    <div class="row">
      <button id="save">저장</button>
    </div>
    <div id="status"></div>
  </div>
</main>
<script>
  const $ = (id) => document.getElementById(id);
  const tokenInput = $('token');
  try { tokenInput.value = sessionStorage.getItem('adminToken') || ''; } catch (e) {}

  const lines = (text) => text.split('\\n').map((s) => s.trim()).filter(Boolean);
  const say = (msg) => { $('status').textContent = msg; };

  async function api(method, body) {
    const token = tokenInput.value.trim();
    try { sessionStorage.setItem('adminToken', token); } catch (e) {}
    const res = await fetch('/api/allowlist', {
      method,
      headers: { 'authorization': 'Bearer ' + token, 'content-type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data.error || ('HTTP ' + res.status));
    return data;
  }

  $('load').onclick = async () => {
    say('불러오는 중...');
    try {
      const data = await api('GET');
      $('apps').value = (data.apps || []).join('\\n');
      $('sites').value = (data.sites || []).join('\\n');
      say('불러왔습니다. ' + (data.updatedAt ? '마지막 저장: ' + data.updatedAt : '아직 저장된 목록이 없습니다.'));
    } catch (e) { say('실패: ' + e.message); }
  };

  $('save').onclick = async () => {
    say('저장 중...');
    try {
      const data = await api('PUT', { apps: lines($('apps').value), sites: lines($('sites').value) });
      $('apps').value = data.apps.join('\\n');
      $('sites').value = data.sites.join('\\n');
      say('저장했습니다. (' + data.updatedAt + ')');
    } catch (e) { say('실패: ' + e.message); }
  };
</script>
</body>
</html>`;

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/') {
      return new Response(PAGE, {
        headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      });
    }

    if (url.pathname !== '/api/allowlist') return json({ error: 'not found' }, 404);
    if (!authorized(request, env)) return json({ error: '인증이 필요합니다.' }, 401);

    if (request.method === 'GET') {
      const data = await env.ALLOWLIST.get(KEY, 'json');
      return json(data ?? { apps: [], sites: [], updatedAt: null });
    }

    if (request.method === 'PUT') {
      let body;
      try {
        body = await request.json();
      } catch {
        return json({ error: 'JSON 형식이 아닙니다.' }, 400);
      }
      const result = normalize(body);
      if (result.error) return json({ error: result.error }, 400);
      await env.ALLOWLIST.put(KEY, JSON.stringify(result.value));
      return json(result.value);
    }

    return json({ error: 'method not allowed' }, 405);
  },
};
