Set-StrictMode -Version 2.0

function Get-SmartCartRoot {
  param([string]$StartPath)
  if ([string]::IsNullOrWhiteSpace($StartPath)) {
    $StartPath = Split-Path -Parent $PSScriptRoot
  }
  $candidate = Resolve-Path -LiteralPath $StartPath
  while ($candidate) {
    $path = $candidate.Path
    $markers = @(
      (Join-Path $path 'pnpm-workspace.yaml'),
      (Join-Path $path 'apps\extension'),
      (Join-Path $path 'apps\server'),
      (Join-Path $path 'packages\contracts'),
      (Join-Path $path 'package.json')
    )
    $allMarkers = $true
    foreach ($marker in $markers) {
      if (!(Test-Path -LiteralPath $marker)) {
        $allMarkers = $false
        break
      }
    }
    if ($allMarkers) {
      return $path
    }
    $parent = Split-Path -Parent $path
    if ([string]::IsNullOrWhiteSpace($parent) -or $parent -eq $path) {
      break
    }
    $candidate = Resolve-Path -LiteralPath $parent
  }
  throw 'Could not locate the SmartCart project root.'
}

function Add-CodexRuntimeToPath {
  $nodeBin = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin'
  if (Test-Path -LiteralPath (Join-Path $nodeBin 'node.exe')) {
    if ($env:Path -notlike "*$nodeBin*") {
      $env:Path = "$nodeBin;$env:Path"
    }
  }
  $fallbackBin = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback'
  if (Test-Path -LiteralPath (Join-Path $fallbackBin 'pnpm.cmd')) {
    if ($env:Path -notlike "*$fallbackBin*") {
      $env:Path = "$fallbackBin;$env:Path"
    }
  }
}

function Get-CommandText {
  param([string]$Name)
  $command = Get-Command $Name -ErrorAction SilentlyContinue
  if ($command) {
    return $command.Source
  }
  return $null
}

function Ensure-Tooling {
  Add-CodexRuntimeToPath
  $node = Get-Command node -ErrorAction SilentlyContinue
  if (!$node) {
    throw 'Node.js was not found. Install Node.js LTS, then run SETUP_SMARTCART.cmd again.'
  }
  $pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
  if (!$pnpm) {
    $corepack = Get-Command corepack -ErrorAction SilentlyContinue
    if ($corepack) {
      Write-Host 'pnpm was not found. Enabling it through Corepack...'
      & corepack enable
      $pnpm = Get-Command pnpm -ErrorAction SilentlyContinue
    }
  }
  if (!$pnpm) {
    throw 'pnpm was not found. Install pnpm or enable Corepack, then run SETUP_SMARTCART.cmd again.'
  }
}

function Test-EnvIgnored {
  param([string]$Root)
  Push-Location $Root
  try {
    $ignored = & git check-ignore -q .env
    return ($LASTEXITCODE -eq 0)
  } finally {
    Pop-Location
  }
}

function Test-EnvTracked {
  param([string]$Root)
  Push-Location $Root
  try {
    $tracked = @(& git ls-files -- .env)
    return ($tracked.Count -gt 0)
  } finally {
    Pop-Location
  }
}

function Ensure-EnvFile {
  param([string]$Root)
  $envPath = Join-Path $Root '.env'
  $examplePath = Join-Path $Root '.env.example'
  if (!(Test-Path -LiteralPath $envPath)) {
    if (!(Test-Path -LiteralPath $examplePath)) {
      throw '.env.example is missing.'
    }
    Copy-Item -LiteralPath $examplePath -Destination $envPath -ErrorAction Stop
  }
  return $envPath
}

function Get-EnvValue {
  param([string]$EnvPath, [string]$Name)
  if (!(Test-Path -LiteralPath $EnvPath)) {
    return $null
  }
  $line = Get-Content -LiteralPath $EnvPath | Where-Object {
    $_ -match "^\s*$([regex]::Escape($Name))\s*="
  } | Select-Object -Last 1
  if (!$line) {
    return $null
  }
  return (($line -replace "^\s*$([regex]::Escape($Name))\s*=", '')).Trim()
}

function Set-EnvValue {
  param([string]$EnvPath, [string]$Name, [string]$Value)
  $lines = @()
  if (Test-Path -LiteralPath $EnvPath) {
    $lines = @(Get-Content -LiteralPath $EnvPath)
  }
  $found = $false
  $updated = foreach ($line in $lines) {
    if ($line -match "^\s*$([regex]::Escape($Name))\s*=") {
      $found = $true
      "$Name=$Value"
    } else {
      $line
    }
  }
  if (!$found) {
    $updated += "$Name=$Value"
  }
  Set-Content -LiteralPath $EnvPath -Value $updated -Encoding UTF8
}

function Get-EnvStatus {
  param([string]$EnvPath, [string]$Name)
  $value = Get-EnvValue -EnvPath $EnvPath -Name $Name
  if ([string]::IsNullOrWhiteSpace($value)) {
    return 'missing'
  }
  if ($value -match '^(changeme|replace|your_|placeholder|todo|example)') {
    return 'placeholder'
  }
  if ($Name -eq 'OPENAI_API_KEY' -and $value.Length -lt 20) {
    return 'invalid'
  }
  if ($Name -eq 'SMARTCART_APPROVAL_SECRET' -and $value.Length -lt 32) {
    return 'invalid'
  }
  if ($Name -eq 'SMARTCART_ALLOWED_ORIGIN' -and $value -notmatch '^chrome-extension://[a-p]{32}$') {
    return 'invalid'
  }
  if ($Name -eq 'SMARTCART_LIVE_WRITES_ENABLED' -and $value -notin @('true', 'false')) {
    return 'invalid'
  }
  return 'configured'
}

function New-ApprovalSecret {
  $bytes = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
  try {
    $rng.GetBytes($bytes)
  } finally {
    $rng.Dispose()
  }
  return ([Convert]::ToBase64String($bytes)).TrimEnd('=').Replace('+', '-').Replace('/', '_')
}

function Ensure-ApprovalSecret {
  param([string]$EnvPath)
  $status = Get-EnvStatus -EnvPath $EnvPath -Name 'SMARTCART_APPROVAL_SECRET'
  if ($status -ne 'configured') {
    Set-EnvValue -EnvPath $EnvPath -Name 'SMARTCART_APPROVAL_SECRET' -Value (New-ApprovalSecret)
    return $true
  }
  return $false
}

function Get-Port4317Process {
  $connections = Get-NetTCPConnection -LocalPort 4317 -State Listen -ErrorAction SilentlyContinue
  if (!$connections) {
    return $null
  }
  $connection = $connections | Select-Object -First 1
  return Get-CimInstance Win32_Process -Filter "ProcessId=$($connection.OwningProcess)" -ErrorAction SilentlyContinue
}

function Test-ProcessBelongsToRoot {
  param([object]$Process, [string]$Root)
  if (!$Process -or !$Process.CommandLine) {
    return $false
  }
  $normalizedRoot = $Root.Replace('\', '/').ToLowerInvariant()
  $commandLine = ([string]$Process.CommandLine).Replace('\', '/').ToLowerInvariant()
  return $commandLine.Contains($normalizedRoot)
}

function Get-BackendHealth {
  try {
    $health = Invoke-RestMethod -Uri 'http://127.0.0.1:4317/health' -Method Get -TimeoutSec 3
    $schemaRevision = ''
    if ($health.PSObject.Properties.Name -contains 'toolSchemaRevision') {
      $schemaRevision = [string]$health.toolSchemaRevision
    }
    return [pscustomobject]@{
      Responds = $true
      Ok = [bool]$health.ok
      OpenAiConfigured = [bool]$health.openAiConfigured
      AllowedOriginConfigured = [bool]$health.allowedOriginConfigured
      LiveWritesEnabled = [bool]$health.liveWritesEnabled
      ToolSchemaRevision = $schemaRevision
      UsingDevelopmentApprovalSecret = [bool]$health.usingDevelopmentApprovalSecret
    }
  } catch {
    return [pscustomobject]@{
      Responds = $false
      Ok = $false
      OpenAiConfigured = $false
      AllowedOriginConfigured = $false
      LiveWritesEnabled = $false
      ToolSchemaRevision = ''
      UsingDevelopmentApprovalSecret = $false
    }
  }
}

function Write-CheckResult {
  param([string]$Root, [string]$Step, [bool]$Succeeded)
  $path = Join-Path $Root '.smartcart-check-result.json'
  $payload = [pscustomobject]@{
    time = (Get-Date).ToString('s')
    step = $Step
    succeeded = $Succeeded
  }
  $payload | ConvertTo-Json -Compress | Set-Content -LiteralPath $path -Encoding UTF8
}

function Get-CheckResultText {
  param([string]$Root)
  $path = Join-Path $Root '.smartcart-check-result.json'
  if (!(Test-Path -LiteralPath $path)) {
    return 'not recorded yet'
  }
  try {
    $result = Get-Content -LiteralPath $path -Raw | ConvertFrom-Json
    $status = if ($result.succeeded) { 'passed' } else { 'failed' }
    return "$($result.step) $status at $($result.time)"
  } catch {
    return 'record unreadable'
  }
}

function Test-ExtensionId {
  param([string]$ExtensionId)
  return ($ExtensionId -match '^[a-p]{32}$')
}

function Get-ExtensionDistPath {
  param([string]$Root)
  return Join-Path $Root 'apps\extension\dist'
}
