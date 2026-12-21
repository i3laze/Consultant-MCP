<#
.SYNOPSIS
    Put Claude Desktop (chats and Code sessions) on the freshly built Consultant-MCP
    without restarting the app.
.DESCRIPTION
    Claude Desktop runs one server process for the chats and one for the Code sessions.
    A Code session's server is started again lazily on its next tool call once the old
    process is gone; the chats' server is replaced by a window reload (F5).
    So this ends the server processes that are older than the build and sends F5.
    The server is read-only and keeps no state, so nothing is lost by ending it.
    A process that already runs the current build is left alone.
.PARAMETER SkipChats
    Do not send F5 to the Claude window.
.PARAMETER DryRun
    Say what would happen and change nothing.
.PARAMETER Force
    Replace the processes even when they already run the current build.
.EXAMPLE
    powershell -NoProfile -ExecutionPolicy Bypass -File .\scripts\Update-ConsultantMcp.ps1
#>
[CmdletBinding()]
param([switch]$SkipChats, [switch]$DryRun, [switch]$Force)

Set-StrictMode -Version 2.0
$ErrorActionPreference = 'Stop'

$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'
$server = Join-Path $dist 'server.js'
if (-not (Test-Path $server)) { throw "Not built: $server is missing. Run 'npx tsc -p .' in $root first." }

$version = 'unknown'
try { $version = [string](Get-Content (Join-Path $root 'package.json') -Raw | ConvertFrom-Json).version } catch { }
$newest = Get-ChildItem $dist -Recurse -Filter '*.js' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
# Source newer than the build means the build was forgotten: say so rather than restart onto old code.
$newestSrc = Get-ChildItem (Join-Path $root 'src') -Recurse -Filter '*.ts' | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if ($newestSrc -and $newestSrc.LastWriteTime -gt $newest.LastWriteTime.AddSeconds(2)) {
    Write-Host ("src\{0} is newer than the build - run 'npx tsc -p .' first, or the restart starts OLD code." -f $newestSrc.Name) -ForegroundColor Yellow
}

function Get-ServerProcesses {
    @(Get-CimInstance Win32_Process -Filter "Name='node.exe'" -ErrorAction SilentlyContinue |
        Where-Object { $_.CommandLine -and $_.CommandLine.ToLower().Contains($server.ToLower()) })
}

$running = Get-ServerProcesses
if ($running.Count -eq 0) {
    Write-Host "No Consultant-MCP process is running: the next tool call starts version $version." -ForegroundColor Green
    return
}

$stale = @()
foreach ($p in $running) {
    $isStale = $p.CreationDate -lt $newest.LastWriteTime
    Write-Host ("pid {0,-6} started {1:HH:mm:ss}  build {2:HH:mm:ss}  -> {3}" -f
        $p.ProcessId, $p.CreationDate, $newest.LastWriteTime, $(if ($isStale) { 'STALE' } else { 'already current' }))
    if ($isStale -or $Force) { $stale += $p }
}
if ($stale.Count -eq 0) {
    Write-Host "Nothing to do - every running process already carries version $version. -Force replaces them anyway." -ForegroundColor Green
    return
}

if ($DryRun) {
    Write-Host ("would end pid(s) {0}{1}" -f (($stale | ForEach-Object { $_.ProcessId }) -join ', '),
        $(if ($SkipChats) { '' } else { ' and send F5 to the Claude window' }))
    Write-Host 'Nothing was changed.'
    return
}

foreach ($p in $stale) {
    try { Stop-Process -Id $p.ProcessId -Force -ErrorAction Stop; Write-Host "ended pid $($p.ProcessId)" }
    catch { Write-Host "could not end pid $($p.ProcessId): $($_.Exception.Message)" -ForegroundColor Red }
}

$f5 = 'skipped'
if (-not $SkipChats) {
    # The window with a title is the shell; the other claude.exe processes are helpers.
    $win = Get-Process -Name 'claude' -ErrorAction SilentlyContinue | Where-Object { $_.MainWindowHandle -ne 0 } | Select-Object -First 1
    if (-not $win) {
        $f5 = 'no Claude window found - press F5 in it yourself'
    } else {
        $wsh = New-Object -ComObject WScript.Shell
        # Never send the keystroke blind: F5 into whatever happens to be focused is someone else's refresh.
        if ($wsh.AppActivate($win.Id)) {
            Start-Sleep -Milliseconds 400
            $wsh.SendKeys('{F5}')
            $f5 = 'sent - chats reload in about 20 s'
        } else {
            $f5 = 'could not focus the Claude window - press F5 in it yourself'
        }
    }
}

# Did the chats' server come back? A Code session starts its own on the next tool call.
$back = 0
if ($f5 -like 'sent*') {
    $deadline = (Get-Date).AddSeconds(40)
    do { Start-Sleep -Seconds 3; $back = @(Get-ServerProcesses | Where-Object { $_.CreationDate -ge $newest.LastWriteTime }).Count }
    while ($back -eq 0 -and (Get-Date) -lt $deadline)
}

Write-Host ''
Write-Host ("version {0} is now what a restarted process runs." -f $version) -ForegroundColor Green
Write-Host ("chats: F5 {0}{1}" -f $f5, $(if ($f5 -like 'sent*') { if ($back -gt 0) { "; $back process(es) back up" } else { '; NO process came back within 40 s - press F5 yourself' } } else { '' }))
Write-Host 'Code sessions: the next Consultant-MCP tool call starts a fresh server.'
