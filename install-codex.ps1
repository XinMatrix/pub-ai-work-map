$ErrorActionPreference = 'Stop'
$skillSource = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot 'skills/ai-coding-map')).Path
$userSkills = Join-Path ([Environment]::GetFolderPath('UserProfile')) '.agents/skills'
$skillLocation = Join-Path $userSkills 'ai-coding-map'

if (Test-Path -LiteralPath $skillLocation) {
    $installed = Get-Item -LiteralPath $skillLocation
    if ($installed.LinkType -eq 'Junction' -and $installed.Target -eq $skillSource) {
        Write-Output "Skill already installed: $skillLocation"
        return
    }
    throw "An existing skill occupies $skillLocation"
}
if (-not (Test-Path -LiteralPath $userSkills)) {
    New-Item -ItemType Directory -Path $userSkills | Out-Null
}
New-Item -ItemType Junction -Path $skillLocation -Target $skillSource | Out-Null
Write-Output "Installed: $skillLocation -> $skillSource"
