# Security notes

**Where data lives**

| System | Folder |
|---|---|
| Windows | `%APPDATA%\SausageMan` |
| macOS | `~/Library/Application Support/SausageMan` |
| Linux | `~/.local/share/SausageMan` |

**What is protected**

- Windows: `data.json` is encrypted with DPAPI for your user. It can't be moved to another machine or account, use Export for that.
- macOS and Linux: `data.json` is not encrypted. Only your user can read the folder.
- `cookies.txt` is plain text on every system, curl reads and writes it.
- Exports contain your tokens and passwords as written.
- Encryption does not stop other programs running as you.

**Scripts**

Pre-request and test scripts run in a Web Worker. They can't call curl or read files, but they can make network requests (`pm.sendRequest`, `fetch`). Read the scripts of collections you did not write.

**Command line**

The runner and MCP server in `cli/` do not sandbox scripts, see [CLI](CLI.md).

**Network**

Requests go through the system `curl`, limited to `http` and `https`. There is no telemetry and no account.
