# NETFORGE Local Agent installer for Windows 10/11
$ErrorActionPreference = "Stop"
$AppName = "NETFORGE Local Agent"
$InstallDir = Join-Path $env:LOCALAPPDATA "NETFORGE\Agent"
$NodeMin = 20

Write-Host "=== $AppName installer ===" -ForegroundColor Cyan

# Check Node.js
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host "Node.js not found. Installing via winget..." -ForegroundColor Yellow
    winget install OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { throw "Node.js installation failed. Install Node.js 20+ manually from https://nodejs.org" }
}
$ver = (node -e "process.stdout.write(process.versions.node.split('.')[0])")
if ([int]$ver -lt $NodeMin) { throw "Node.js $ver found; need $NodeMin or newer." }

# Copy agent files
New-Item -ItemType Directory -Force -Path $InstallDir | Out-Null
Copy-Item -Path (Join-Path $PSScriptRoot "agent.js") -Destination $InstallDir -Force
Copy-Item -Path (Join-Path $PSScriptRoot "package.json") -Destination $InstallDir -Force

# Generate a token
$token = "nf_" + ([guid]::NewGuid().ToString("N"))
[Environment]::SetEnvironmentVariable("NETFORGE_AGENT_TOKEN", $token, "User")
$env:NETFORGE_AGENT_TOKEN = $token

# Create a startup shortcut
$WshShell = New-Object -ComObject WScript.Shell
$Startup = [Environment]::GetFolderPath("Startup")
$Shortcut = $WshShell.CreateShortcut((Join-Path $Startup "NETFORGE Agent.lnk"))
$Shortcut.TargetPath = "node"
$Shortcut.Arguments = "`"$InstallDir\agent.js`""
$Shortcut.WorkingDirectory = $InstallDir
$Shortcut.WindowStyle = 7
$Shortcut.Save()

# Create uninstaller
$uninstall = @"
`$ErrorActionPreference='SilentlyContinue'
Remove-Item -Recurse -Force '$InstallDir'
Remove-Item -Force (Join-Path '$Startup' 'NETFORGE Agent.lnk')
[Environment]::SetEnvironmentVariable('NETFORGE_AGENT_TOKEN', `$null, 'User')
Write-Host 'NETFORGE Local Agent uninstalled.'
"@
Set-Content -Path (Join-Path $InstallDir "uninstall.ps1") -Value $uninstall

Write-Host ""
Write-Host "Installed to $InstallDir" -ForegroundColor Green
Write-Host "Agent token (save this in NETFORGE): $token" -ForegroundColor Yellow
Write-Host "The agent starts automatically at login. Starting now..."
Start-Process -WindowStyle Hidden -FilePath "node" -ArgumentList "`"$InstallDir\agent.js`"" -WorkingDirectory $InstallDir
Write-Host "Open NETFORGE -> Network Intelligence -> Local Network Scanner and paste the token."