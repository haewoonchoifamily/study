# 본인 PC에서 Cloudflare Worker(allowlist-admin)를 배포하는 스크립트
# 사용법 (PowerShell, 이 폴더에서):
#   powershell -ExecutionPolicy Bypass -File .\deploy.ps1
# 사전 조건: Node.js 설치, `npx wrangler login` 완료

$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

$configPath = Join-Path $PSScriptRoot 'wrangler.jsonc'
$placeholder = 'REPLACE_WITH_KV_NAMESPACE_ID'

Write-Host '== 1. Cloudflare 로그인 상태 확인' -ForegroundColor Cyan
npx wrangler whoami
if ($LASTEXITCODE -ne 0) { throw '로그인되어 있지 않습니다. `npx wrangler login` 을 먼저 실행하세요.' }

if ((Get-Content $configPath -Raw) -match $placeholder) {
    Write-Host '== 2. KV 네임스페이스 생성' -ForegroundColor Cyan
    $out = npx wrangler kv namespace create ALLOWLIST 2>&1 | Out-String
    Write-Host $out
    if ($out -notmatch '([0-9a-f]{32})') { throw 'KV 네임스페이스 id를 출력에서 찾지 못했습니다.' }
    $id = $matches[1]
    (Get-Content $configPath -Raw).Replace($placeholder, $id) | Set-Content $configPath -Encoding UTF8
    Write-Host "wrangler.jsonc 에 KV id 기록: $id" -ForegroundColor Green
} else {
    Write-Host '== 2. KV id 이미 설정됨 (생성 건너뜀)' -ForegroundColor Yellow
}

Write-Host '== 3. 관리자 토큰(ADMIN_TOKEN) 등록 - 값을 입력하세요' -ForegroundColor Cyan
npx wrangler secret put ADMIN_TOKEN
if ($LASTEXITCODE -ne 0) { throw 'ADMIN_TOKEN 등록에 실패했습니다.' }

Write-Host '== 4. 배포' -ForegroundColor Cyan
npx wrangler deploy
if ($LASTEXITCODE -ne 0) { throw '배포에 실패했습니다.' }

Write-Host '완료. 위에 출력된 workers.dev 주소를 브라우저로 여세요.' -ForegroundColor Green
