. (Join-Path $PSScriptRoot 'SmartCart.Common.ps1')

$root = Get-SmartCartRoot -StartPath (Split-Path -Parent $PSScriptRoot)
$distPath = Get-ExtensionDistPath -Root $root
$manifest = Join-Path $distPath 'manifest.json'

Write-Host 'SmartCart extension folder'
Write-Host "Unpacked extension path: $distPath"

if (!(Test-Path -LiteralPath $manifest)) {
  Write-Host 'The extension build is missing. Double-click SETUP_SMARTCART.cmd first.' -ForegroundColor Yellow
  exit 1
}

try {
  Set-Clipboard -Value $distPath
  Write-Host 'The extension folder path was copied to the clipboard.'
} catch {
  Write-Host 'Could not copy the path to the clipboard, but the path is shown above.'
}

Invoke-Item -LiteralPath $distPath
Write-Host 'Explorer opened to the exact folder Chrome needs.'
