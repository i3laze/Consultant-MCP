# Node.js для Консультант-MCP

Сервер и плагин ChatGPT запускаются командой `node`. Нужен Node.js 22 или новее, доступный в PATH.

## Проверка

```powershell
node --version
```

- **22 или новее** — ничего делать не нужно.
- **Старше 22** — ничего не ставьте сами, выбор за пользователем:
  - обновить установленный Node: `winget upgrade OpenJS.NodeJS.LTS` (для установки на всю машину нужны права администратора);
  - или удалить старый Node и поставить переносной блоком ниже. Пока старый Node стоит на всю машину, переносной его не перекроет: системный PATH идёт раньше пользовательского.
- **Команда не найдена** — поставьте переносной Node блоком ниже.

## Переносной Node в профиль пользователя

Без прав администратора:

- Node ставится в `%LOCALAPPDATA%\Programs\nodejs`;
- эта папка добавляется в пользовательский PATH.

Блок сам повторяет проверку: если Node уже есть в PATH, он ничего не скачивает.

```powershell
$node = Get-Command node -ErrorAction SilentlyContinue
if ($node -and [int]((& node --version).TrimStart('v').Split('.')[0]) -ge 22) {
  "Node.js $(& node --version) уже установлен: $($node.Source)"
} elseif ($node) {
  "Установлен Node.js $(& node --version) ($($node.Source)), нужен 22 или новее. Ничего не установлено:"
  "обновите его или удалите и поставьте переносной - см. NODE.md."
} else {
  $ProgressPreference = 'SilentlyContinue'
  $dir  = "$env:LOCALAPPDATA\Programs\nodejs"
  $arch = if ($env:PROCESSOR_ARCHITECTURE -eq 'ARM64') { 'arm64' } else { 'x64' }
  $v    = ((Invoke-RestMethod https://nodejs.org/dist/index.json) | Where-Object { $_.lts } | Select-Object -First 1).version
  $zip  = "$env:TEMP\node-$v-win-$arch.zip"
  Invoke-WebRequest "https://nodejs.org/dist/$v/node-$v-win-$arch.zip" -OutFile $zip -UseBasicParsing
  Add-Type -AssemblyName System.IO.Compression.FileSystem
  Remove-Item "$env:TEMP\node-$v" -Recurse -Force -ErrorAction SilentlyContinue
  [IO.Compression.ZipFile]::ExtractToDirectory($zip, "$env:TEMP\node-$v")
  New-Item -ItemType Directory -Force $dir | Out-Null
  Copy-Item "$env:TEMP\node-$v\node-$v-win-$arch\*" $dir -Recurse -Force
  $path = [Environment]::GetEnvironmentVariable('Path', 'User')
  if (($path -split ';') -notcontains $dir) {
    [Environment]::SetEnvironmentVariable('Path', ((@($path -split ';' | Where-Object { $_ }) + $dir) -join ';'), 'User')
  }
  $env:Path = "$dir;$env:Path"
  "Node.js $(& node --version) установлен в $dir"
}
```

Обновить переносной Node: удалите папку `%LOCALAPPDATA%\Programs\nodejs` и выполните блок снова.

## Важно

- Node должен быть именно в PATH, а не в папке сервера.
- Не прописывайте путь к `node.exe` в файлы плагина: в `~/.codex/plugins/cache` они перезаписываются при обновлении.
- Клиенты получают PATH при запуске: после установки Node перезапустите ChatGPT или Claude.
