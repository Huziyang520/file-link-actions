# Copy this plugin into the OpenCode global plugin directory.
# Run manually; the plugin is not installed automatically.
$ErrorActionPreference = "Stop"

$source = Split-Path -Parent $PSScriptRoot
$target = Join-Path $env:USERPROFILE ".config\opencode\plugins\file-link-actions"

Write-Host "source: $source"
Write-Host "target: $target"

New-Item -ItemType Directory -Force -Path $target | Out-Null

Get-ChildItem $source -Force | Where-Object {
  $_.Name -notin @("tools", "dist", ".git")
} | ForEach-Object {
  Copy-Item $_.FullName -Destination $target -Recurse -Force
}

Write-Host "installed. restart OpenCode Desktop, then check Settings > Extensions > Plugins."
