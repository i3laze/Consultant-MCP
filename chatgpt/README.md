# Плагин Консультант-MCP для ChatGPT

> [!NOTE]
> Плагин подготовлен с помощью ИИ (ChatGPT) и проверен на ChatGPT Desktop для Windows. Это неофициальный плагин: он не связан с компанией «КонсультантПлюс».

Плагин подключает к ChatGPT Desktop (локальные диалоги Codex) сервер [Consultant-MCP](../README.md), установленный на этом компьютере. Своего кода в плагине нет: только описание, значок и запускатель сервера. Базы и настройки хранятся в установке сервера.

Работу в обычном режиме Chat ChatGPT не подтверждаем: локальные серверы там не видны.

## Установка на Windows

1. Установите сервер по [основной инструкции](../README.md#установка): клонировать, `npm install`, `npm run build`, затем `node dist/cli.js setup --base "<папка КонсультантПлюс>"`.
2. Укажите полный путь к `dist\server.js` в пользовательской переменной среды `CONSULTANT_MCP_SERVER`:

   ```powershell
   [Environment]::SetEnvironmentVariable('CONSULTANT_MCP_SERVER', (Resolve-Path '.\dist\server.js').Path, 'User')
   ```

   Команду выполняйте в папке сервера.
3. Установите плагин из папки `chatgpt` этого репозитория:

   ```powershell
   codex plugin marketplace add .\chatgpt
   codex plugin add consultant-mcp@consultant-mcp
   ```

4. Перезапустите ChatGPT, чтобы он получил переменную среды. В новом локальном диалоге выберите `@Консультант-MCP` и попросите вызвать `law_databases`.

Если сервер уже подключён к ChatGPT отдельно (запись `[mcp_servers...]` в `~/.codex/config.toml`), оставьте одно подключение: плагин или эту запись.
