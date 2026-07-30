param([string]$ExtensionId)

. (Join-Path $PSScriptRoot 'SmartCart.Common.ps1')

$root = Get-SmartCartRoot -StartPath (Split-Path -Parent $PSScriptRoot)
Set-Location $root

Write-Host 'Set SmartCart Chrome extension ID'
Write-Host "Project: $root"

try {
  if (!(Test-EnvIgnored -Root $root)) {
    throw '.env is not ignored by Git. Refusing to update local configuration.'
  }
  if (Test-EnvTracked -Root $root) {
    throw '.env appears to be tracked by Git. Refusing to update local configuration.'
  }
  $envPath = Ensure-EnvFile -Root $root
  [void](Ensure-ApprovalSecret -EnvPath $envPath)

  $extensionId = $ExtensionId
  if ([string]::IsNullOrWhiteSpace($extensionId)) {
    $extensionId = Read-Host 'Paste only the 32-character Chrome extension ID'
  }
  if ($extensionId -ne $extensionId.Trim()) {
    throw 'The extension ID must not include spaces.'
  }
  if (!(Test-ExtensionId -ExtensionId $extensionId)) {
    throw 'That does not look like a Chrome extension ID. Use only the 32 lowercase letters shown in Chrome.'
  }

  Set-EnvValue -EnvPath $envPath -Name 'SMARTCART_ALLOWED_ORIGIN' -Value "chrome-extension://$extensionId"
  Write-Host 'Chrome extension origin saved.'
  Write-Host 'Restart SmartCart with START_SMARTCART.cmd if the server is running.'
} catch {
  Write-Host "Could not save the extension ID: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
