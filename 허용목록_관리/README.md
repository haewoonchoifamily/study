# 허용 앱 · 허용 사이트 관리 (Cloudflare Worker)

`windows/allowlist/AllowlistFirewall.ps1`에서 쓸 허용 앱·허용 사이트 목록을 웹에서 관리하는 Worker입니다.
목록은 Workers KV에 저장됩니다. **인증이 없으므로 Worker 주소를 아는 사람은 누구나 목록을 바꿀 수 있습니다. 주소를 외부에 공유하지 마세요.**

## 구성
- `GET /` : 관리 페이지
- `GET /api/allowlist` : 목록 조회
- `PUT /api/allowlist` : 목록 저장 `{"apps": [...], "sites": [...]}`

## 배포 순서
```bash
cd 허용목록_관리
npm install -g wrangler            # 또는 npx 사용
wrangler login                     # 또는 CLOUDFLARE_API_TOKEN 환경변수 설정

wrangler kv namespace create ALLOWLIST
# 출력된 id를 wrangler.jsonc 의 REPLACE_WITH_KV_NAMESPACE_ID 에 넣기

wrangler deploy
```

## 입력 규칙
- 허용 앱: 실행 파일 전체 경로(.exe). `C:\...` 또는 `%ProgramFiles%\...` 형식
- 허용 사이트: 도메인 (`https://`, 경로, 포트는 자동 제거). 하위 도메인은 따로 입력

## 참고
- 목록 저장 후 PC에서는 `AllowlistFirewall.ps1 -Action Apply`를 다시 실행해야 방화벽에 반영됩니다.
- 인증을 다시 넣고 싶으면 `ADMIN_TOKEN` 검사를 추가하거나 Cloudflare Access로 보호하세요.
