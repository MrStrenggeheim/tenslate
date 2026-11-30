# TenSlate MCP bridge

In a trusted workspace, TenSlate registers Claude Code with local project scope for each eligible workspace folder when `axonquill.claude.autoConnect` is enabled.
Local folders and folders on the active VS Code remote host qualify.
An existing `axonquill` registration in user, project or local configuration takes precedence.
The registered server entry point lives in VS Code extension storage so an extension update can replace the bundle at the same path.

| Interface | Identifier used by existing clients |
| --- | --- |
| Claude Code registration and MCP implementation name | `axonquill` (display title **TenSlate**) |
| VS Code MCP definition provider | `axonquill.tools` (server label **TenSlate**) |
| VS Code window binding | `AXONQUILL_WINDOW`, `AXONQUILL_SESSION` |
| Discovery directory override | `AXONQUILL_RUNTIME_DIR` |
| Default runtime location | Unix `/tmp/axonquill-<uid>` or Windows `Axonquill\run` under local app data (home fallback) |
| Windows named pipe | `\\.\pipe\axonquill-<window-id>` |

VS Code chat starts the server from **MCP: List Servers** and binds it to the current trusted window.
Native Claude discovers a live window on the same machine and account using the most specific workspace root containing its working directory.
If two windows advertise that root, close the duplicate and retry.
To disconnect native Claude, turn off **TenSlate › Claude: Auto Connect** and run `claude mcp remove --scope local axonquill` from the project.
