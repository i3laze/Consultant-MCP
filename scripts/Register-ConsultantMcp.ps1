<#
.SYNOPSIS
    Adds the Consultant-MCP entry to Claude Desktop's config once the app has exited.
.DESCRIPTION
    Claude Desktop rewrites claude_desktop_config.json from its in-memory copy, so an
    mcpServers entry added while it runs is lost on its next write. This script does NOT
    close the app: it waits until no claude.exe of the app is left, then adds the entry
    (idempotent) and keeps a backup beside the config. Close the app yourself when no
    other session is busy, then start it again.
    Log: %LOCALAPPDATA%\consultant-mcp\register.log
.PARAMETER Remove
    Remove the entry instead of adding it.
#>
param([int]$TimeoutHours = 24, [switch]$Remove)

$root = Split-Path $PSScriptRoot -Parent
$server = Join-Path $root 'dist\server.js'
if (-not (Test-Path $server)) { throw "Not built: $server is missing. Run 'npx tsc -p .' in $root first." }
$node = (Get-Command node -ErrorAction Stop).Source

$logDir = "$env:LOCALAPPDATA\consultant-mcp"
New-Item -ItemType Directory -Force $logDir | Out-Null
$log = Join-Path $logDir 'register.log'
function Write-Log([string]$Text) {
    Add-Content $log ("{0:yyyy-MM-dd HH:mm:ss} {1}" -f (Get-Date), $Text)
    Write-Host $Text
}

# Store (MSIX) build first, then the classic installer's location.
$config = @(
    (Get-ChildItem "$env:LOCALAPPDATA\Claude-Data\*\claude_desktop_config.json" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName),
    (Get-ChildItem "$env:LOCALAPPDATA\Packages\Claude_*\LocalCache\Roaming\Claude\claude_desktop_config.json" -ErrorAction SilentlyContinue | Select-Object -ExpandProperty FullName),
    "$env:APPDATA\Claude\claude_desktop_config.json"
) | Where-Object { $_ -and (Test-Path $_) } | Select-Object -First 1
if (-not $config) { throw 'claude_desktop_config.json not found' }

function Test-AppRunning {
    [bool](Get-CimInstance Win32_Process -Filter "Name='claude.exe'" |
        Where-Object { $_.ExecutablePath -like '*\WindowsApps\Claude_*' -or $_.ExecutablePath -like '*\AnthropicClaude\*' })
}

if (Test-AppRunning) {
    Write-Log "Claude Desktop is running. Close it (tray icon > Quit) when no other session is busy; waiting..."
    $deadline = (Get-Date).AddHours($TimeoutHours)
    while (Test-AppRunning) {
        if ((Get-Date) -gt $deadline) { Write-Log 'timeout, nothing changed'; exit 1 }
        Start-Sleep -Seconds 2
    }
}

# node keeps key order and formatting; PS 5.1 ConvertTo-Json does not.
$js = @'
const fs = require('fs');
const [path, node, server, remove] = process.argv.slice(1);
const c = JSON.parse(fs.readFileSync(path, 'utf8').replace(/^\uFEFF/, ''));
c.mcpServers ??= {};
// alwaysLoad: the client loads the tools with the conversation instead of on demand, so that a chat sees
// law_search before it decides to search the web (Claude Code documents it; other clients ignore it).
const entry = { command: node, args: [server], alwaysLoad: true };
const same = JSON.stringify(c.mcpServers['Consultant-MCP']) === JSON.stringify(entry);
if (remove === '1') {
  if (!('Consultant-MCP' in c.mcpServers)) { console.log('not present'); process.exit(0); }
  delete c.mcpServers['Consultant-MCP'];
} else {
  if (same) { console.log('already present'); process.exit(0); }
  c.mcpServers['Consultant-MCP'] = entry;
}
fs.writeFileSync(path, JSON.stringify(c, null, 2));
console.log((remove === '1' ? 'removed' : 'added') + '; servers: ' + Object.keys(c.mcpServers).join(', '));
'@
Copy-Item $config "$config.bak-consultant" -Force
$flag = if ($Remove) { '1' } else { '0' }
$result = & $node -e $js $config $node $server $flag 2>&1
Write-Log "$config : $result"
Write-Log 'Start Claude Desktop again.'
