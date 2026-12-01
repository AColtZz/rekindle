# Install Rekindle (formerly Betterbird Minimal) into a Betterbird/Thunderbird profile on Windows.
# Windows counterpart of scripts/install.sh. Needs only Windows PowerShell 5.1 (built in).
#   theme\userChrome.css + theme\in-content.css + local\userChrome.local.css -> <profile>\chrome\userChrome.css
#   theme\in-content.css                                                     -> <profile>\chrome\userContent.css
#   theme\user.js + local\user.local.js                                      -> <profile>\user.js
#   addon\  (zipped)                                                          -> <profile>\extensions\acoltzz@rekindle.xpi
#   toolbar layout, hidden menu bar, folder modes, header layout              -> <profile>\xulstore.json
#
# Usage (from the repo folder, Betterbird closed):
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -ProfileDir "C:\path\to\profile"
#   powershell -ExecutionPolicy Bypass -File scripts\install.ps1 -PrintProfile
[CmdletBinding()]
param(
    [string]$ProfileDir,
    [switch]$PrintProfile
)
$ErrorActionPreference = 'Stop'
$Repo     = Split-Path -Parent $PSScriptRoot
$LocalDir = if ($env:LOCAL_DIR) { $env:LOCAL_DIR } else { Join-Path $Repo 'local' }
$Utf8     = New-Object System.Text.UTF8Encoding($false)   # UTF-8 without BOM

function Find-Profile {
    foreach ($base in @("$env:APPDATA\Betterbird", "$env:APPDATA\Thunderbird")) {
        $ini = Join-Path $base 'profiles.ini'
        if (-not (Test-Path $ini)) { continue }
        $lines = Get-Content $ini
        # Prefer the profile locked in by an [Install...] section, else the first Default=1 profile
        $p = $null; $inInstall = $false
        foreach ($l in $lines) {
            if ($l -match '^\[Install') { $inInstall = $true; continue }
            if ($l -match '^\[') { $inInstall = $false; continue }
            if ($inInstall -and $l -match '^Default=(.+)$') { $p = $Matches[1]; break }
        }
        if (-not $p) {
            $path = $null; $isRel = $true
            foreach ($l in $lines) {
                if ($l -match '^\[Profile') { $path = $null; $isRel = $true }
                elseif ($l -match '^Path=(.+)$') { $path = $Matches[1] }
                elseif ($l -match '^IsRelative=0') { $isRel = $false }
                elseif ($l -match '^Default=1' -and $path) { $p = $path; break }
            }
            if ($p -and -not $isRel) { return $p }
        }
        if ($p) {
            if ([System.IO.Path]::IsPathRooted($p)) { return $p }
            return (Join-Path $base ($p -replace '/', '\'))
        }
    }
    return $null
}

if (-not $ProfileDir) { $ProfileDir = Find-Profile }
if (-not $ProfileDir) { throw 'no profile found; pass it with -ProfileDir "C:\path\to\profile"' }
if (-not (Test-Path (Join-Path $ProfileDir 'prefs.js'))) { throw "not a profile: $ProfileDir" }
if ($PrintProfile) { Write-Output $ProfileDir; exit 0 }

$running = Get-Process -Name betterbird, thunderbird -ErrorAction SilentlyContinue
if ($running) { throw 'Betterbird is running. Quit it first (File > Exit), then run this again.' }

function Read-Text([string]$path) {
    if (Test-Path $path) { return [System.IO.File]::ReadAllText($path) } else { return '' }
}
function Write-Text([string]$path, [string]$text) {
    [System.IO.File]::WriteAllText($path, $text, $Utf8)
}

# Record the original profile state once, so scripts/toggle.sh-style restore stays possible.
# Needs Python; skipped (with a note) when it is not installed.
# (skips the WindowsApps "python" stub that only opens the Microsoft Store)
$py = Get-Command py, python3, python -CommandType Application -ErrorAction SilentlyContinue |
      Where-Object { $_.Source -notlike '*\WindowsApps\*' } | Select-Object -First 1
if ($py) {
    & $py.Source (Join-Path $Repo 'scripts\profile_state.py') snapshot $ProfileDir $Repo
} else {
    Write-Host 'python not found: original-state snapshot skipped (backups in backup\ still made)'
}

# Back up the files about to be replaced
$stamp  = Get-Date -Format 'yyyyMMdd-HHmmss'
$chrome = Join-Path $ProfileDir 'chrome'
$backup = Join-Path $Repo 'backup'
New-Item -ItemType Directory -Force -Path $chrome, $backup | Out-Null
foreach ($f in @('chrome\userChrome.css', 'chrome\userContent.css', 'user.js')) {
    $src = Join-Path $ProfileDir $f
    if (Test-Path $src) { Copy-Item $src (Join-Path $backup ("{0}.{1}" -f (Split-Path $f -Leaf), $stamp)) }
}

$nl = "`n"
$inContent = Read-Text (Join-Path $Repo 'theme\in-content.css')
Write-Text (Join-Path $chrome 'userChrome.css') ((Read-Text (Join-Path $Repo 'theme\userChrome.css')) + $nl + $inContent + $nl + (Read-Text (Join-Path $LocalDir 'userChrome.local.css')))
Write-Text (Join-Path $chrome 'userContent.css') $inContent
Write-Text (Join-Path $ProfileDir 'user.js') ((Read-Text (Join-Path $Repo 'theme\user.js')) + $nl + (Read-Text (Join-Path $LocalDir 'user.local.js')))

# Add-on: the ready-built rekindle.xpi from the release zip; without it (a git checkout) zip addon\ into dist\rekindle.xpi. Sideloaded (enabled via extensions.autoDisableScopes in user.js).
# Built by hand instead of Compress-Archive: entry names must use forward slashes.
$addon = Join-Path $Repo 'addon'
$bundled = Join-Path $Repo 'rekindle.xpi'
$ext = Join-Path $ProfileDir 'extensions'
if (Test-Path $bundled) {
    New-Item -ItemType Directory -Force -Path $ext | Out-Null
    Copy-Item $bundled (Join-Path $ext 'acoltzz@rekindle.xpi') -Force
} elseif (Test-Path $addon) {
    Add-Type -AssemblyName System.IO.Compression, System.IO.Compression.FileSystem
    $dist = Join-Path $Repo 'dist'
    New-Item -ItemType Directory -Force -Path $dist | Out-Null
    $xpi = Join-Path $dist 'rekindle.xpi'
    if (Test-Path $xpi) { Remove-Item $xpi }
    $zip = [System.IO.Compression.ZipFile]::Open($xpi, 'Create')
    try {
        $root = (Resolve-Path $addon).Path.TrimEnd('\') + '\'
        Get-ChildItem $addon -Recurse -File | ForEach-Object {
            $name = $_.FullName.Substring($root.Length) -replace '\\', '/'
            [void][System.IO.Compression.ZipFileExtensions]::CreateEntryFromFile($zip, $_.FullName, $name, 'Optimal')
        }
    } finally { $zip.Dispose() }
    $ext = Join-Path $ProfileDir 'extensions'
    New-Item -ItemType Directory -Force -Path $ext | Out-Null
    Copy-Item $xpi (Join-Path $ext 'acoltzz@rekindle.xpi') -Force
}
# the add-on before its rename to Rekindle: remove it, or both would run
$old = Join-Path $ext 'cards@betterbird-minimal.xpi'
if (Test-Path $old) { Remove-Item $old -Force }
Write-Host "installed into $ProfileDir"

# Toolbar layout + hidden menu bar live in xulstore.json (same values as install.sh)
$storePath = Join-Path $ProfileDir 'xulstore.json'
$store = if (Test-Path $storePath) { (Read-Text $storePath) | ConvertFrom-Json } else { New-Object PSObject }
function Get-Child($obj, [string]$key) {
    if (-not ($obj.PSObject.Properties.Name -contains $key)) {
        $obj | Add-Member -NotePropertyName $key -NotePropertyValue (New-Object PSObject)
    }
    return $obj.$key
}
function Set-Value($obj, [string]$key, $value) {
    if ($obj.PSObject.Properties.Name -contains $key) { $obj.$key = $value }
    else { $obj | Add-Member -NotePropertyName $key -NotePropertyValue $value }
}
$win = Get-Child $store 'chrome://messenger/content/messenger.xhtml'
Set-Value (Get-Child $win 'unifiedToolbar') 'state' '{"mail": ["write-message", "get-messages", "spacer", "search-bar", "spacer", "archive", "delete"]}'
Set-Value (Get-Child $win 'toolbar-menubar') 'autohide' 'true'
# Folder pane: all folders + tags ("Labels" section)
$tree = Get-Child $win 'folderTree'
$mode = if ($tree.mode) { $tree.mode } else { 'all' }
if (-not (($mode -split ',') -contains 'tags')) { Set-Value $tree 'mode' "$mode,tags" }
# Message header: icon-only buttons, sender avatar, large subject, no "From:/To:" labels
Set-Value (Get-Child $win 'messageHeader') 'layout' '{"buttonStyle": "only-icons", "showAvatar": true, "showBigAvatar": false, "subjectLarge": true, "hideLabels": true, "showFullAddress": false}'
Write-Text $storePath ($store | ConvertTo-Json -Depth 10)
Write-Host 'toolbar layout and menu-bar autohide written'
Write-Host 'start Betterbird to see the theme'
