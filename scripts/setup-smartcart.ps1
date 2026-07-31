param([switch]$NoPause)

. (Join-Path $PSScriptRoot 'SmartCart.Common.ps1')

$root = Get-SmartCartRoot -StartPath (Split-Path -Parent $PSScriptRoot)
Set-Location $root

Write-Host 'SmartCart setup'
Write-Host "Project: $root"

try {
  Ensure-Tooling
  Write-Host "Node: $(& node --version)"
  Write-Host "pnpm: $(& pnpm --version)"

  if (!(Test-EnvIgnored -Root $root)) {
    throw '.env is not ignored by Git. Refusing to create or edit local secrets.'
  }
  if (Test-EnvTracked -Root $root) {
    throw '.env appears to be tracked by Git. Refusing to continue.'
  }

  $envPath = Ensure-EnvFile -Root $root
  $generatedSecret = Ensure-ApprovalSecret -EnvPath $envPath
  if ([string]::IsNullOrWhiteSpace((Get-EnvValue -EnvPath $envPath -Name 'SMARTCART_LIVE_WRITES_ENABLED'))) {
    Set-EnvValue -EnvPath $envPath -Name 'SMARTCART_LIVE_WRITES_ENABLED' -Value 'false'
  }
  if ($generatedSecret) {
    Write-Host 'Generated a local approval secret.'
  } else {
    Write-Host 'Existing approval secret preserved.'
  }

  Write-Host 'Installing dependencies...'
  & pnpm install
  if ($LASTEXITCODE -ne 0) {
    Write-CheckResult -Root $root -Step 'pnpm install' -Succeeded $false
    throw 'Dependency installation failed.'
  }

  Write-Host 'Building SmartCart...'
  & pnpm build
  if ($LASTEXITCODE -ne 0) {
    Write-CheckResult -Root $root -Step 'pnpm build' -Succeeded $false
    throw 'Build failed.'
  }

  Write-Host 'Running full project checks...'
  & pnpm check
  if ($LASTEXITCODE -ne 0) {
    Write-CheckResult -Root $root -Step 'pnpm check' -Succeeded $false
    throw 'Project checks failed.'
  }
  Write-CheckResult -Root $root -Step 'pnpm check' -Succeeded $true

  Write-Host ''
  & powershell.exe -NoProfile -ExecutionPolicy Bypass -File (Join-Path $root 'scripts\smartcart-doctor.ps1') -AllowServerStopped

  Write-Host ''
  Write-Host 'Setup completed.'
  Write-Host 'Next: run OPEN_EXTENSION_FOLDER.cmd, load the unpacked extension in Chrome, then run SET_EXTENSION_ID.cmd.'
} catch {
  Write-Host ''
  Write-Host "Setup stopped: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
