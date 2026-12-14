# NETFORGE Local Agent installer for Windows 10/11
$ErrorActionPreference = "Stop"
$AppName = "NETFORGE Local Agent"
$InstallDir = Join-Path $env:LOCALAPPDATA "NETFORGE\Agent"
$NodeMin = 20

function Refresh-Path {
    $env:Path = [System.Environment]::GetEnvironmentVariable("Path","Machine") + ";" + [System.Environment]::GetEnvironmentVariable("Path","User")
}

function Add-ToUserPath($dir) {
    if (-not (Test-Path $dir)) { return }
    $userPath = [System.Environment]::GetEnvironmentVariable("Path","User")
    if (-not $userPath) { $userPath = "" }
    if ($userPath -notlike "*$dir*") {
        [Environment]::SetEnvironmentVariable("Path", ($userPath.TrimEnd(';') + ";" + $dir), "User")
    }
    Refresh-Path
}

Write-Host "=== $AppName installer ===" -ForegroundColor Cyan

# Check Node.js
$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
    Write-Host "Node.js not found. Installing via winget..." -ForegroundColor Yellow
    winget install OpenJS.NodeJS.LTS --silent --accept-package-agreements --accept-source-agreements
    Refresh-Path
    $node = Get-Command node -ErrorAction SilentlyContinue
    if (-not $node) { throw "Node.js installation failed. Install Node.js 20+ manually from https://nodejs.org" }
}
$ver = (node -e "process.stdout.write(process.versions.node.split('.')[0])")
if ([int]$ver -lt $NodeMin) { throw "Node.js $ver found; need $NodeMin or newer." }

# Check winget (needed for Nmap and Wireshark)
$winget = Get-Command winget -ErrorAction SilentlyContinue
if (-not $winget) { Write-Host "winget not found. Nmap and Wireshark must be installed manually." -ForegroundColor Yellow }

# Nmap
$nmap = Get-Command nmap -ErrorAction SilentlyContinue
if (-not $nmap) {
    $nmapExe = "C:\Program Files (x86)\Nmap\nmap.exe"
    if (Test-Path $nmapExe) { $nmap = $nmapExe }
}
if (-not $nmap -and $winget) {
    Write-Host "Nmap not found. Installing via winget..." -ForegroundColor Yellow
    winget install -e --id Insecure.Nmap --silent --accept-package-agreements --accept-source-agreements
    Refresh-Path
    $nmap = Get-Command nmap -ErrorAction SilentlyContinue
    if (-not $nmap -and (Test-Path "C:\Program Files (x86)\Nmap\nmap.exe")) { $nmap = "C:\Program Files (x86)\Nmap\nmap.exe" }
}
Add-ToUserPath "C:\Program Files (x86)\Nmap"
if ($nmap) { Write-Host "Nmap: installed" -ForegroundColor Green } else { Write-Host "Nmap: NOT installed (install from https://nmap.org)" -ForegroundColor Red }

# Wireshark (includes TShark and Npcap)
$tsharkExe = "C:\Program Files\Wireshark\tshark.exe"
$tshark = Get-Command tshark -ErrorAction SilentlyContinue
if (-not $tshark -and (Test-Path $tsharkExe)) { $tshark = $tsharkExe }
if (-not $tshark -and $winget) {
    Write-Host "Wireshark/TShark not found. Installing via winget (this can take a few minutes)..." -ForegroundColor Yellow
    winget install -e --id WiresharkFoundation.Wireshark --silent --accept-package-agreements --accept-source-agreements
    Refresh-Path
    $tshark = Get-Command tshark -ErrorAction SilentlyContinue
    if (-not $tshark -and (Test-Path $tsharkExe)) { $tshark = $tsharkExe }
}
Add-ToUserPath "C:\Program Files\Wireshark"
if ($tshark) { Write-Host "Wireshark / TShark: installed" -ForegroundColor Green } else { Write-Host "Wireshark / TShark: NOT installed (install from https://wireshark.org)" -ForegroundColor Red }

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
Write-Host 'NETFORGE Local Agent uninstalled. Nmap and Wireshark were not removed.'
"@
Set-Content -Path (Join-Path $InstallDir "uninstall.ps1") -Value $uninstall

Write-Host ""
Write-Host "Installed to $InstallDir" -ForegroundColor Green
Write-Host "Agent token (save this in NETFORGE): $token" -ForegroundColor Yellow
Write-Host "The agent starts automatically at login. Starting now..."
Start-Process -WindowStyle Hidden -FilePath "node" -ArgumentList "`"$InstallDir\agent.js`"" -WorkingDirectory $InstallDir
Write-Host "Open NETFORGE -> Network Intelligence -> Local Network Scanner and paste the token."
Write-Host "Packet capture with TShark needs Npcap. If capture fails, reinstall Wireshark with the Npcap option."
