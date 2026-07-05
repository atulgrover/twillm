# Overview

This handbook describes **TWILLM**, a system with three strictly separated components:

1. **THEIA IDE** (`ide/`) — pulled from https://github.com/eclipse-theia/theia-ide as a standalone Eclipse Theia desktop application. To update: `cd ide && git pull && yarn install && yarn build:prod`.
2. **API server** (`api-server/`) — a lightweight Express service that accepts Office/PDF/TiddlyWiki uploads, converts them to Markdown via `markitdown`, and writes the result into the case workspace.
3. **TWILLM** (`twillm/` + `twillm-wiki/`) — the TiddlyWiki vault watcher and wiki instance that serves the Markdown content as live tiddlers for RAG.

The runtime data flow is:

1. User logs into THEIA and opens a workspace: an external case folder such as `/Documents/Case_Alpha/` (or `Case_Beta/`, etc.). These live **outside** the TWILLM app folder.
2. User uploads a document in THEIA → THEIA POSTs it to `http://localhost:3001/import`.
3. `api-server` converts the file to Markdown and drops it into `<case>/<subfolder>/`.
4. TWILLM watches the case directory and picks up the new `.md` file as a live tiddler.
5. THEIA AI reads from the same case workspace for Retrieval‑Augmented Generation.

> **Warning:** Some tools (e.g. Claude Code) leak `ELECTRON_RUN_AS_NODE=1` into child shells. If Theia crashes with `Cannot read properties of undefined (reading 'whenReady')`, unset it before starting Electron:
> ```bash
> unset ELECTRON_RUN_AS_NODE
> ```
