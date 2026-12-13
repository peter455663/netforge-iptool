# NETFORGE Network Intelligence

Unified interface for five inspection modules across two execution environments.

## Navigation
Open NETFORGE, then Platform -> Network Intelligence (#network).

## Modules
- Wi-Fi Security Audit
- Network Discovery
- Nmap Integration
- Traffic Analyzer
- Device Monitor

Only selected modules run. No scan starts on page load. Every scan requires explicit consent and an authorized target.

## Environments
### Cloud Scanner
- Runs on a separate backend (scanner/).
- Analyzes cloud-side targets and traffic.
- Cannot see the user's home Wi-Fi or LAN.
- Requires NETWORK_SCANNER_URL to be set in Vercel.

### Local Network Scanner
- Uses the Windows Local Agent (local-agent/).
- Binds to 127.0.0.1 only.
- Requires the agent to be running and a token.

## Cloud backend deployment
1. Build and run scanner/Dockerfile or `node scanner/server.js`.
2. Set SCANNER_TOKEN (optional but recommended).
3. Set NETWORK_SCANNER_URL in Vercel to the backend HTTPS URL.
4. Install nmap and tshark on the backend for full functionality.

## Local agent installation
- Windows: run local-agent/install.ps1 in PowerShell.
- Requires Node.js 20+.
- Token is printed by the installer and by the agent on startup.
- Uninstall: run local-agent/uninstall.ps1 or the generated uninstaller.

## Security
- Strict input validation and allowlisted modules.
- No arbitrary shell commands.
- Rate limiting and concurrency limits.
- Local agent binds to localhost only and validates origins.
- No telemetry, no automatic packet uploads, no payload capture.
