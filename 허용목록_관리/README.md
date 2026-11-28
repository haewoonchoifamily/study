# 허용 앱 · 허용 사이트 관리 (Cloudflare Worker)

`windows/allowlist/AllowlistFirewall.ps1`에서 쓸 허용 앱·허용 사이트 목록을 웹에서 관리하는 Worker입니다.
목록은 Workers KV에 저장되고, 모든 API 호출에는 관리자 토큰(`ADMIN_TOKEN`)이 필요합니다.

## 구성
- `GET /` : 관리 페이지
- `GET /api/allowlist` : 목록 조회 (`Authorization: Bearer <ADMIN_TOKEN>`)
- `PUT /api/allowlist` : 목록 저장 `{"apps": [...], "sites": [...]}` (같은 토큰 필요)

## 배포 순서
```bash
cd 허용목록_관리
npm install -g wrangler            # 또는 npx 사용
wrangler login                     # 또는 CLOUDFLARE_API_TOKEN 환경변수 설정

wrangler kv namespace create ALLOWLIST
# 출력된 id를 wrangler.jsonc 의 REPLACE_WITH_KV_NAMESPACE_ID 에 넣기

wrangler secret put ADMIN_TOKEN    # 길고 무작위인 값 입력
wrangler deploy
```

## 입력 규칙
- 허용 앱: 실행 파일 전체 경로(.exe). `C:\...` 또는 `%ProgramFiles%\...` 형식
- 허용 사이트: 도메인 (`https://`, 경로, 포트는 자동 제거). 하위 도메인은 따로 입력

## 참고
- 목록 저장 후 PC에서는 `AllowlistFirewall.ps1 -Action Apply`를 다시 실행해야 방화벽에 반영됩니다.
- 관리자 토큰이 유출되면 `wrangler secret put ADMIN_TOKEN`으로 즉시 바꾸세요.
