param([switch]$AllowServerStopped)

. (Join-Path $PSScriptRoot 'SmartCart.Common.ps1')

$root = Get-SmartCartRoot -StartPath (Split-Path -Parent $PSScriptRoot)
Set-Location $root
Add-CodexRuntimeToPath

$envPath = Join-Path $root '.env'
$distPath = Get-ExtensionDistPath -Root $root
$portProcess = Get-Port4317Process
$health = Get-BackendHealth
$nodeCommand = Get-Command node -ErrorAction SilentlyContinue
$pnpmCommand = Get-Command pnpm -ErrorAction SilentlyContinue

$envExists = Test-Path -LiteralPath $envPath
$openAiStatus = if ($envExists) { Get-EnvStatus -EnvPath $envPath -Name 'OPENAI_API_KEY' } else { 'missing' }
$secretStatus = if ($envExists) { Get-EnvStatus -EnvPath $envPath -Name 'SMARTCART_APPROVAL_SECRET' } else { 'missing' }
$originStatus = if ($envExists) { Get-EnvStatus -EnvPath $envPath -Name 'SMARTCART_ALLOWED_ORIGIN' } else { 'missing' }
$liveWritesStatus = if ($envExists) { Get-EnvStatus -EnvPath $envPath -Name 'SMARTCART_LIVE_WRITES_ENABLED' } else { 'missing' }
$originValid = ($originStatus -eq 'configured')

Write-Host 'SmartCart Doctor'
Write-Host "Project root: $root"
Write-Host "Operating system: $([System.Environment]::OSVersion.VersionString)"
Write-Host "Node version: $(if ($nodeCommand) { & node --version } else { 'missing' })"
Write-Host "pnpm version: $(if ($pnpmCommand) { & pnpm --version } else { 'missing' })"
Write-Host "Dependencies installed: $(if (Test-Path -LiteralPath (Join-Path $root 'node_modules')) { 'yes' } else { 'no' })"
Write-Host ".env exists: $(if ($envExists) { 'yes' } else { 'no' })"
Write-Host "OPENAI_API_KEY configured: $(if ($openAiStatus -eq 'configured') { 'yes' } else { 'no' })"
Write-Host "SMARTCART_APPROVAL_SECRET configured: $(if ($secretStatus -eq 'configured') { 'yes' } else { 'no' })"
Write-Host "SMARTCART_ALLOWED_ORIGIN configured: $(if ($originStatus -eq 'configured') { 'yes' } else { 'no' })"
Write-Host "SMARTCART_LIVE_WRITES_ENABLED: $(if ((Get-EnvValue -EnvPath $envPath -Name 'SMARTCART_LIVE_WRITES_ENABLED') -eq 'true') { 'yes' } else { 'no' })"
Write-Host "Allowed origin format valid: $(if ($originValid) { 'yes' } else { 'no' })"
Write-Host "Extension build exists: $(if (Test-Path -LiteralPath $distPath) { 'yes' } else { 'no' })"
Write-Host "Extension manifest exists: $(if (Test-Path -LiteralPath (Join-Path $distPath 'manifest.json')) { 'yes' } else { 'no' })"
Write-Host "Unpacked extension path: $distPath"
if ($portProcess) {
  $belongs = Test-ProcessBelongsToRoot -Process $portProcess -Root $root
  Write-Host "Port 4317 status: in use by PID $($portProcess.ProcessId), SmartCart repo: $(if ($belongs) { 'yes' } else { 'no' })"
} else {
  Write-Host 'Port 4317 status: not running'
}
Write-Host "Backend health status: $(if ($health.Responds -and $health.Ok) { 'healthy' } else { 'not running' })"
Write-Host "Backend OpenAI configured status: $(if ($health.OpenAiConfigured) { 'yes' } else { 'no' })"
Write-Host "Backend extension origin configured status: $(if ($health.AllowedOriginConfigured) { 'yes' } else { 'no' })"
Write-Host "Backend live cart writes enabled: $(if ($health.LiveWritesEnabled) { 'yes' } else { 'no' })"
Write-Host "Backend tool schema current: $(if ($health.ToolSchemaRevision -eq 'candidate-registry-v1') { 'yes' } else { 'no' })"
Write-Host "Latest check/build result: $(Get-CheckResultText -Root $root)"

$exitCode = 0
$nextAction = 'Run START_SMARTCART.cmd when ready.'
if (!$nodeCommand -or !$pnpmCommand -or !(Test-Path -LiteralPath (Join-Path $root 'node_modules')) -or !(Test-Path -LiteralPath (Join-Path $distPath 'manifest.json')) -or !$envExists -or $secretStatus -ne 'configured') {
  $exitCode = 30
  $nextAction = 'Run SETUP_SMARTCART.cmd.'
} elseif ($openAiStatus -ne 'configured') {
  $exitCode = 10
  $nextAction = 'Run SET_OPENAI_KEY.cmd.'
} elseif ($originStatus -ne 'configured') {
  $exitCode = 10
  $nextAction = 'Load the extension in Chrome, then run SET_EXTENSION_ID.cmd.'
} elseif ($health.Responds -and $health.ToolSchemaRevision -ne 'candidate-registry-v1') {
  $exitCode = 20
  $nextAction = 'Close any old SmartCart Server window. If none is visible, restart Windows, then run START_SMARTCART.cmd.'
} elseif (!$health.Responds -and !$AllowServerStopped) {
  $exitCode = 20
  $nextAction = 'Run START_SMARTCART.cmd.'
}

Write-Host "Next action: $nextAction"
exit $exitCode
