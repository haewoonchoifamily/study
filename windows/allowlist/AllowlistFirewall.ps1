#Requires -RunAsAdministrator
<#
.SYNOPSIS
  Windows 허용목록 방화벽: 지정한 앱만 실행 가능하고, 지정한 사이트(IP)로만 접속되게 합니다.

.DESCRIPTION
  동작 방식
  1. 기본 아웃바운드 정책을 "차단"으로 변경 (모든 프로필)
  2. 기존 Windows의 아웃바운드 "허용" 규칙은 백업 후 비활성화 (허용목록 밖의 통신 차단을 위해)
  3. DNS(설정된 DNS 서버), 루프백, DHCP만 공통으로 허용
  4. 허용 앱마다 규칙을 만들어, 허용 사이트의 IP로 80/443 통신만 허용
  5. 허용 사이트 IP는 DNS로 조회하므로, CDN 등으로 IP가 바뀌면 -Action Apply 를 주기적으로 다시 실행해야 합니다.

.USAGE
  관리자 PowerShell에서 실행
    .\AllowlistFirewall.ps1                   # 토글: 비밀번호 입력 후 켜기/끄기
    .\AllowlistFirewall.ps1 -Action Apply     # 적용 또는 사이트 IP 갱신 (비밀번호 없음, 자동 갱신용)
    .\AllowlistFirewall.ps1 -Action Restore   # 원래 상태로 복구

  1시간마다 자동 갱신 (관리자 CMD):
    schtasks /Create /TN AllowlistRefresh /SC HOURLY /RU SYSTEM /RL HIGHEST ^
      /TR "powershell -ExecutionPolicy Bypass -File C:\path\AllowlistFirewall.ps1 -Action Apply"

.NOTES
  - Windows 업데이트, Microsoft Store, 시간 동기화 등 허용목록에 없는 기능은 동작하지 않습니다.
  - 관리자 권한을 가진 사용자는 이 설정을 되돌릴 수 있으므로 "통제/관리" 용도이며 보안 경계는 아닙니다.
  - 원격 접속(RDP 등)으로 적용하면 연결이 끊길 수 있으니 로컬에서 실행하세요.
  - VPN, IPv6 전환, 앱 자체 프록시 등은 규칙에 따라 차단/우회될 수 있습니다. 필요하면 테스트 후 조정하세요.
#>
param(
    [ValidateSet('Toggle', 'Apply', 'Restore')]
    [string]$Action = 'Toggle'
)

# ============== 설정 (여기만 수정) ==============
# 허용할 앱: 실행 파일 전체 경로
$AllowedApps = @(
    "$env:ProgramFiles\Google\Chrome\Application\chrome.exe"
    # "C:\Program Files\Microsoft Office\root\Office16\WINWORD.EXE"
)

# 허용할 사이트: 도메인 (하위 도메인은 따로 적어야 합니다)
$AllowedSites = @(
    'notebooklm.google.com'
    'accounts.google.com'
    'ssl.gstatic.com'
    'www.gstatic.com'
    'fonts.googleapis.com'
    'lh3.googleusercontent.com'
)
# ===============================================

$Prefix     = 'AL-'
$BackupFile = Join-Path $PSScriptRoot 'allowlist-backup.json'
$WebPorts   = @(80, 443)

# 토글(켜기/끄기) 비밀번호의 SHA-256 해시. 비밀번호를 바꾸려면 아래 명령으로 해시를 만들어 교체하세요.
#   [BitConverter]::ToString([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::UTF8.GetBytes('새비밀번호'))).Replace('-','').ToLower()
$PasswordHash = '020b814ff057ea78192256d388d9a9d02a04484b90c9158ecbd31e86498581f6'

function Test-Password {
    $sec = Read-Host '비밀번호' -AsSecureString
    $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($sec)
    try { $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr) }
    finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr) }
    $sha = [System.Security.Cryptography.SHA256]::Create()
    $hex = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($plain))).Replace('-', '').ToLower()
    return ($hex -eq $PasswordHash)
}

function Test-AllowlistOn {
    return ((Get-NetFirewallRule -DisplayName "$Prefix*" -ErrorAction SilentlyContinue | Measure-Object).Count -gt 0)
}

function Show-Menu {
    $state = if (Test-AllowlistOn) { '허용목록 적용 중 (지정한 앱/사이트만 가능)' } else { '전체 허용 (모든 앱/사이트 가능)' }
    Write-Host "현재 상태: $state" -ForegroundColor Cyan
    Write-Host ' 1. 허용목록 적용 (지정한 앱/사이트만 사용)'
    Write-Host ' 2. 전체 허용 (모든 앱/사이트 다시 사용)'
    Write-Host ' 3. 취소'
    $choice = Read-Host '선택'
    if (-not $choice -or $choice -eq '3') { return }
    if ($choice -notin '1', '2') { Write-Host '잘못된 선택입니다.' -ForegroundColor Red; return }
    if (-not (Test-Password)) { Write-Host '비밀번호가 맞지 않습니다.' -ForegroundColor Red; return }
    if ($choice -eq '1') { Apply-Allowlist } else { Restore-Original }
}

function Remove-AllowlistRules {
    Get-NetFirewallRule -DisplayName "$Prefix*" -ErrorAction SilentlyContinue | Remove-NetFirewallRule
}

function Get-SiteAddresses {
    $set = New-Object System.Collections.Generic.HashSet[string]
    foreach ($site in $AllowedSites) {
        foreach ($type in 'A', 'AAAA') {
            Resolve-DnsName -Name $site -Type $type -ErrorAction SilentlyContinue |
                Where-Object { $_.IPAddress } |
                ForEach-Object { [void]$set.Add($_.IPAddress) }
        }
    }
    if ($set.Count -eq 0) { throw '허용 사이트의 IP를 하나도 찾지 못했습니다. DNS/도메인을 확인하세요.' }
    return @($set)
}

function Save-Backup {
    # 최초 적용 때만 원래 상태를 저장합니다.
    if (Test-Path $BackupFile) { return }
    $disabled = Get-NetFirewallRule -Direction Outbound -Action Allow -Enabled True |
        Where-Object { $_.DisplayName -notlike "$Prefix*" } |
        Select-Object -ExpandProperty Name
    $profiles = Get-NetFirewallProfile | ForEach-Object {
        [pscustomobject]@{ Name = $_.Name; Outbound = [string]$_.DefaultOutboundAction }
    }
    [pscustomobject]@{
        DisabledRules = @($disabled)
        Profiles      = @($profiles)
    } | ConvertTo-Json -Depth 4 | Set-Content -Path $BackupFile -Encoding UTF8
}

function Apply-Allowlist {
    Save-Backup

    # 기존 아웃바운드 허용 규칙 비활성화 (백업에 기록된 것)
    $backup = Get-Content $BackupFile -Raw | ConvertFrom-Json
    if ($backup.DisabledRules.Count -gt 0) {
        Disable-NetFirewallRule -Name $backup.DisabledRules -ErrorAction SilentlyContinue
    }

    # 이전 허용목록 규칙 제거 후 재생성 (IP 갱신). 규칙을 모두 만든 뒤에 차단을 켭니다.
    Remove-AllowlistRules
    $siteIps = Get-SiteAddresses
    $dnsServers = @((Get-DnsClientServerAddress -AddressFamily IPv4, IPv6).ServerAddresses | Sort-Object -Unique)

    # 공통 허용: DNS(설정된 서버만), 루프백, DHCP
    New-NetFirewallRule -DisplayName "${Prefix}DNS-UDP" -Direction Outbound -Action Allow -Protocol UDP -RemotePort 53 -RemoteAddress $dnsServers | Out-Null
    New-NetFirewallRule -DisplayName "${Prefix}DNS-TCP" -Direction Outbound -Action Allow -Protocol TCP -RemotePort 53 -RemoteAddress $dnsServers | Out-Null
    New-NetFirewallRule -DisplayName "${Prefix}Loopback" -Direction Outbound -Action Allow -RemoteAddress 127.0.0.1, ::1 | Out-Null
    New-NetFirewallRule -DisplayName "${Prefix}DHCP" -Direction Outbound -Action Allow -Protocol UDP -LocalPort 68 -RemotePort 67 | Out-Null

    # 허용 앱: 허용 사이트 IP로만 웹 통신 가능
    $i = 0
    foreach ($app in $AllowedApps) {
        $i++
        if (-not (Test-Path $app)) { Write-Warning "실행 파일을 찾을 수 없음: $app"; continue }
        $name = "$Prefix$i-" + (Split-Path $app -Leaf)
        New-NetFirewallRule -DisplayName "$name-TCP" -Direction Outbound -Action Allow -Program $app `
            -Protocol TCP -RemotePort $WebPorts -RemoteAddress $siteIps | Out-Null
        # 브라우저의 HTTP/3(QUIC) 대응
        New-NetFirewallRule -DisplayName "$name-UDP" -Direction Outbound -Action Allow -Program $app `
            -Protocol UDP -RemotePort 443 -RemoteAddress $siteIps | Out-Null
    }

    # 모든 허용 규칙이 만들어진 뒤에만 기본 정책을 차단으로 바꿉니다.
    Set-NetFirewallProfile -Profile Domain, Private, Public -DefaultOutboundAction Block

    Write-Host "적용 완료. 앱 $($AllowedApps.Count)개, 사이트 IP $($siteIps.Count)개" -ForegroundColor Green
}

function Restore-Original {
    Remove-AllowlistRules
    if (Test-Path $BackupFile) {
        $backup = Get-Content $BackupFile -Raw | ConvertFrom-Json
        if ($backup.DisabledRules.Count -gt 0) {
            Enable-NetFirewallRule -Name $backup.DisabledRules -ErrorAction SilentlyContinue
        }
        foreach ($p in $backup.Profiles) {
            Set-NetFirewallProfile -Name $p.Name -DefaultOutboundAction $p.Outbound
        }
        Remove-Item $BackupFile
    }
    else {
        Set-NetFirewallProfile -Profile Domain, Private, Public -DefaultOutboundAction Allow
    }
    Write-Host '원래 상태로 복구했습니다.' -ForegroundColor Green
}

switch ($Action) {
    'Toggle'  { Show-Menu }
    'Apply'   { Apply-Allowlist }
    'Restore' { Restore-Original }
}
