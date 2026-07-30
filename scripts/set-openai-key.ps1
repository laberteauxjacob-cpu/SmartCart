. (Join-Path $PSScriptRoot 'SmartCart.Common.ps1')

$root = Get-SmartCartRoot -StartPath (Split-Path -Parent $PSScriptRoot)
Set-Location $root

Write-Host 'Set SmartCart OpenAI API key'
Write-Host "Project: $root"

try {
  if (!(Test-EnvIgnored -Root $root)) {
    throw '.env is not ignored by Git. Refusing to write the API key.'
  }
  if (Test-EnvTracked -Root $root) {
    throw '.env appears to be tracked by Git. Refusing to write the API key.'
  }
  $envPath = Ensure-EnvFile -Root $root
  [void](Ensure-ApprovalSecret -EnvPath $envPath)

  $secure = Read-Host 'Paste the OpenAI API key here; it will not be shown' -AsSecureString
  $bstr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secure)
  try {
    $plain = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($bstr)
    if ([string]::IsNullOrWhiteSpace($plain) -or $plain.Trim().Length -lt 20) {
      throw 'The entered value was empty or too short to be an API key.'
    }
    Set-EnvValue -EnvPath $envPath -Name 'OPENAI_API_KEY' -Value $plain.Trim()
  } finally {
    [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
  }

  Write-Host 'OpenAI API key saved locally. The value was not displayed.'
  Write-Host 'Restart SmartCart with START_SMARTCART.cmd if the server is running.'
} catch {
  Write-Host "Could not save the OpenAI API key: $($_.Exception.Message)" -ForegroundColor Red
  exit 1
}
