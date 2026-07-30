. (Join-Path $PSScriptRoot 'SmartCart.Common.ps1')

$root = Get-SmartCartRoot -StartPath (Split-Path -Parent $PSScriptRoot)
Set-Location $root

Write-Host 'Start SmartCart'
Write-Host "Project: $root"

try {
  Ensure-Tooling
  $envPath = Ensure-EnvFile -Root $root
  [void](Ensure-ApprovalSecret -EnvPath $envPath)

  $openAiStatus = Get-EnvStatus -EnvPath $envPath -Name 'OPENAI_API_KEY'
  if ($openAiStatus -ne 'configured') {
    Write-Host 'OpenAI API key is missing. Double-click SET_OPENAI_KEY.cmd first.'
    exit 10
  }

  $originStatus = Get-EnvStatus -EnvPath $envPath -Name 'SMARTCART_ALLOWED_ORIGIN'
  if ($originStatus -ne 'configured') {
    Write-Host 'Chrome extension ID is not configured. Load the extension in Chrome, then double-click SET_EXTENSION_ID.cmd.'
    exit 10
  }

  $dist = Get-ExtensionDistPath -Root $root
  if (!(Test-Path -LiteralPath (Join-Path $dist 'manifest.json'))) {
    Write-Host 'Extension build is missing. Building once now...'
    & pnpm build
    if ($LASTEXITCODE -ne 0) {
      throw 'Build failed; SmartCart was not started.'
    }
  }

  $process = Get-Port4317Process
  if ($process) {
    if (Test-ProcessBelongsToRoot -Process $process -Root $root) {
      $health = Get-BackendHealth
      if ($health.Responds -and $health.Ok) {
        $configurationLoaded =
          $health.OpenAiConfigured -and
          $health.AllowedOriginConfigured -and
          !$health.UsingDevelopmentApprovalSecret -and
          $health.ToolSchemaRevision -eq 'no-url-format-keywords-v1'
        if ($configurationLoaded) {
          Write-Host "SmartCart backend is already running on http://127.0.0.1:4317 (PID $($process.ProcessId))."
          Write-Host 'To stop it, close the SmartCart Server window that owns it.'
          exit 0
        }
        Write-Host "Restarting existing SmartCart backend (PID $($process.ProcessId)) so it picks up local configuration..."
        try {
          Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
        } catch {
          Write-Host 'Windows would not allow SmartCart to stop the stale backend automatically.'
          Write-Host 'Close any old SmartCart Server window. If none is visible, restart Windows, then double-click START_SMARTCART.cmd again.'
          exit 21
        }
        Start-Sleep -Seconds 2
      } else {
        Write-Host "Restarting unhealthy SmartCart backend (PID $($process.ProcessId))..."
        try {
          Stop-Process -Id $process.ProcessId -Force -ErrorAction Stop
        } catch {
          Write-Host 'Windows would not allow SmartCart to stop the unhealthy backend automatically.'
          Write-Host 'Close any old SmartCart Server window. If none is visible, restart Windows, then double-click START_SMARTCART.cmd again.'
          exit 21
        }
        Start-Sleep -Seconds 2
      }
      $process = $null
    } else {
      Write-Host "Port 4317 is already in use by PID $($process.ProcessId)."
      $health = Get-BackendHealth
      if ($health.Responds) {
        Write-Host 'A SmartCart-like backend is responding there, but Windows did not expose enough process information to prove it belongs to this repository.'
        Write-Host 'Close any old SmartCart Server window. If none is visible, restart Windows, then double-click START_SMARTCART.cmd again.'
      } else {
        Write-Host 'It does not look like this SmartCart repository, so I will not stop it.'
      }
      exit 20
    }
  }

  $nodeBin = Join-Path $env:USERPROFILE '.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin'
  $command = "title SmartCart Server; `$env:Path='$nodeBin;' + `$env:Path; Set-Location '$root'; pnpm --filter @smartcart/server dev"
  $started = Start-Process -FilePath 'powershell.exe' -ArgumentList @('-NoExit','-NoProfile','-ExecutionPolicy','Bypass','-Command',$command) -WorkingDirectory $root -PassThru
  Write-Host "Started SmartCart Server window (PID $($started.Id))."

  $ready = $false
  for ($i = 0; $i -lt 20; $i++) {
    Start-Sleep -Milliseconds 750
    $health = Get-BackendHealth
    if ($health.Responds -and $health.Ok) {
      $ready = $true
      break
    }
  }
  if (!$ready) {
    throw 'SmartCart server did not become healthy in time.'
  }
  Write-Host 'SmartCart backend is healthy at http://127.0.0.1:4317/health.'
  Write-Host 'To stop SmartCart, close the SmartCart Server window.'
} catch {
  Write-Host "Could not start SmartCart: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
