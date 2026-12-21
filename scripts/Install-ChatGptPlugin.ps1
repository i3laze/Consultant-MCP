<#
.SYNOPSIS
    Connects this Consultant-MCP installation to ChatGPT Desktop through its plugin.
.DESCRIPTION
    Run after `npm run build` and `node dist/cli.js setup`. The script:
      1. writes the path of dist\server.js to the user variable CONSULTANT_MCP_SERVER
         (ChatGPT runs its own copy of the plugin, which finds the server by this variable);
      2. adds the plugin marketplace from the chatgpt folder of this repository and installs
         the plugin consultant-mcp from it (codex plugin marketplace add / codex plugin add);
      3. reports an [mcp_servers] entry for this server in ~/.codex/config.toml, if there is
         one: together with the plugin it starts a second copy. Nothing is removed.
    Restart ChatGPT afterwards so it sees the variable and the plugin.
.PARAMETER Codex
    Path to the codex executable when it is not on PATH.
#>
param([string]$Codex)

$ErrorActionPreference = 'Stop'
$root = Split-Path $PSScriptRoot -Parent
$server = Join-Path $root 'dist\server.js'
$market = Join-Path $root 'chatgpt'

if (-not (Test-Path $server)) { throw "Not built: $server is missing. Run 'npm install' and 'npm run build' in $root first." }
$config = Join-Path $root 'consultant-mcp.config.json'
if (-not (Test-Path $config)) {
    Write-Warning "No databases configured yet: run node dist/cli.js setup --base `"<ConsultantPlus folder>`" in $root."
}

# 1. The variable the plugin's launcher reads.
$current = [Environment]::GetEnvironmentVariable('CONSULTANT_MCP_SERVER', 'User')
if ($current -ne $server) {
    [Environment]::SetEnvironmentVariable('CONSULTANT_MCP_SERVER', $server, 'User')
    if ($current) { Write-Host "CONSULTANT_MCP_SERVER: $server (was $current)" }
    else { Write-Host "CONSULTANT_MCP_SERVER: $server (set)" }
} else {
    Write-Host "CONSULTANT_MCP_SERVER: $server (already set)"
}

# 2. The plugin.
if (-not $Codex) {
    $cmd = Get-Command codex -ErrorAction SilentlyContinue
    if ($cmd) { $Codex = $cmd.Source }
}
if (-not $Codex) {
    throw "codex was not found on PATH. Run these two commands with the codex of ChatGPT Desktop (or pass -Codex <path>):`n  codex plugin marketplace add `"$market`"`n  codex plugin add consultant-mcp@consultant-mcp"
}
& $Codex plugin marketplace add $market
if ($LASTEXITCODE -ne 0) { throw "codex plugin marketplace add failed (exit $LASTEXITCODE)" }
& $Codex plugin add 'consultant-mcp@consultant-mcp'
if ($LASTEXITCODE -ne 0) { throw "codex plugin add failed (exit $LASTEXITCODE)" }
Write-Host 'Plugin consultant-mcp installed from the chatgpt folder of this repository.'

# 3. A second connection of the same server.
$toml = Join-Path $env:USERPROFILE '.codex\config.toml'
if (Test-Path $toml) {
    $text = [IO.File]::ReadAllText($toml)
    $hits = [regex]::Matches($text, '(?m)^\[mcp_servers\.([^\]]+)\]') |
        Where-Object { $_.Groups[1].Value -match 'consultant' }
    $byPath = $text -match [regex]::Escape(($server -replace '\\', '\\'))
    if ($hits -or $byPath) {
        $names = ($hits | ForEach-Object { $_.Groups[1].Value }) -join ', '
        Write-Warning "~/.codex/config.toml also starts this server ($names): with the plugin, two copies will run. Tell the user; nothing was changed there."
    }
}
Write-Host 'Restart ChatGPT, then in a new local chat pick @Консультант-MCP and ask it to call databases.'
