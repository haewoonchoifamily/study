// 이미지 섹션 뷰어 — 공개 설정 저장용 Worker
// GET  /api/config          공개 중인 설정 (누구나)
// GET  /api/image/:id       공개 중인 이미지 (누구나)
// POST /api/auth            관리자 암호 확인
// POST /api/image           이미지 올리기 (관리자)
// PUT  /api/config          섹션 설정 공개 (관리자)
// 관리자 암호: Worker 비밀값 ADMIN_CODE (없으면 기본값 DEFAULT_ADMIN_CODE)

const DEFAULT_ADMIN_CODE = "dgprof";
const MAX_IMAGE_BYTES = 24 * 1024 * 1024; // KV 값 한도(25MiB) 안쪽
const MAX_CUTS = 299;
const IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const ID_RE = /^[0-9a-f-]{36}$/;

const json = (data, status = 200, extra = {}) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra },
  });
const fail = (status, error) => json({ error }, status);

async function digest(s) {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
}
async function safeEqual(a, b) {
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}
async function isAdmin(req, env) {
  const m = /^Bearer (.+)$/.exec(req.headers.get("authorization") || "");
  if (!m) return false;
  return safeEqual(m[1], env.ADMIN_CODE || DEFAULT_ADMIN_CODE);
}

const nums = (a, max) =>
  Array.isArray(a) && a.length <= MAX_CUTS && a.every((n) => Number.isFinite(n) && n > 0 && n < max)
    ? [...new Set(a.map(Math.round))].sort((p, q) => p - q)
    : null;

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const path = url.pathname;
    if (!path.startsWith("/api/")) return env.ASSETS.fetch(req);

    if (path === "/api/config" && req.method === "GET") {
      const config = await env.VIEWER.get("config", "json");
      return json({ config: config || null });
    }

    const img = /^\/api\/image\/([0-9a-f-]+)$/.exec(path);
    if (img && req.method === "GET") {
      if (!ID_RE.test(img[1])) return fail(404, "없는 이미지입니다.");
      const { value, metadata } = await env.VIEWER.getWithMetadata("image:" + img[1], "arrayBuffer");
      if (!value) return fail(404, "없는 이미지입니다.");
      const type = metadata && IMAGE_TYPES.has(metadata.type) ? metadata.type : "application/octet-stream";
      return new Response(value, {
        headers: { "content-type": type, "x-content-type-options": "nosniff", "cache-control": "public, max-age=31536000, immutable" },
      });
    }

    if (path === "/api/auth" && req.method === "POST") {
      return (await isAdmin(req, env)) ? json({ ok: true }) : fail(401, "암호가 맞지 않습니다.");
    }

    if (path === "/api/image" && req.method === "POST") {
      if (!(await isAdmin(req, env))) return fail(401, "암호가 맞지 않습니다.");
      const type = (req.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
      if (!IMAGE_TYPES.has(type)) return fail(415, "PNG, JPG, WebP, GIF 이미지만 올릴 수 있어요.");
      const len = Number(req.headers.get("content-length") || 0);
      if (len > MAX_IMAGE_BYTES) return fail(413, "이미지가 너무 커요. 24MB 이하로 올려 주세요.");
      const buf = await req.arrayBuffer();
      if (!buf.byteLength) return fail(400, "빈 파일입니다.");
      if (buf.byteLength > MAX_IMAGE_BYTES) return fail(413, "이미지가 너무 커요. 24MB 이하로 올려 주세요.");
      const id = crypto.randomUUID();
      await env.VIEWER.put("image:" + id, buf, { metadata: { type } });
      return json({ id });
    }

    if (path === "/api/config" && req.method === "PUT") {
      if (!(await isAdmin(req, env))) return fail(401, "암호가 맞지 않습니다.");
      let b;
      try { b = await req.json(); } catch { return fail(400, "올바른 요청이 아닙니다."); }
      if (!b || typeof b.assetId !== "string" || !ID_RE.test(b.assetId)) return fail(400, "이미지 정보가 없습니다.");
      if (!Number.isInteger(b.w) || !Number.isInteger(b.h) || b.w < 1 || b.h < 1 || b.w > 100000 || b.h > 100000) return fail(400, "이미지 크기가 올바르지 않습니다.");
      const hCuts = nums(b.hCuts, b.h), vCuts = nums(b.vCuts, b.w);
      if (!hCuts || !vCuts) return fail(400, "나누는 선 정보가 올바르지 않습니다.");
      const exists = await env.VIEWER.getWithMetadata("image:" + b.assetId, "stream");
      if (!exists.value) return fail(400, "올린 이미지를 찾을 수 없습니다. 다시 올려 주세요.");
      await exists.value.cancel();
      const secs = (hCuts.length + 1) * (vCuts.length + 1);
      const titles = Array.isArray(b.titles) && b.titles.length === secs && b.titles.every((t) => typeof t === "string")
        ? b.titles.map((t) => t.slice(0, 120)) : null;
      const prev = await env.VIEWER.get("config", "json");
      const config = {
        assetId: b.assetId,
        name: typeof b.name === "string" ? b.name.slice(0, 200) : "이미지",
        outType: b.outType === "image/jpeg" ? "image/jpeg" : "image/png",
        w: b.w, h: b.h, hCuts, vCuts, titles,
        updatedAt: new Date().toISOString(),
      };
      await env.VIEWER.put("config", JSON.stringify(config));
      if (prev && prev.assetId && prev.assetId !== config.assetId && ID_RE.test(prev.assetId)) {
        await env.VIEWER.delete("image:" + prev.assetId); // 예전 이미지는 정리
      }
      return json({ ok: true, sections: secs });
    }

    return fail(404, "없는 주소입니다.");
  },
};
