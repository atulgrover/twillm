# Import Flow

This chapter explains the step‑by‑step process that occurs when a user uploads a document through THEIA.

1. **File selection** – The user chooses a file (PDF, DOCX, XLSX, or plain Markdown) in THEIA and optionally provides a *case* name (e.g., `Case_Alpha`).
2. **POST /import** – THEIA (or a curl/script helper) sends a multipart/form‑data request to `http://localhost:3001/import` (the Express server in `api-server/server.js`).
3. **Temporary storage** – `multer` stores the uploaded file in `api-server/uploads/`.
4. **Conversion** – `api-server/converter.js` runs the `markitdown` binary to turn the raw file into a markdown string.
5. **Vault write** – The markdown is saved under `/Documents/<case>/<folder>/` as `<original‑name>.md`. This location is watched by TWILLM’s dynamic store, so the content becomes a live tiddler.
6. **Tiddler write** – A `.tid` file is created in `twillm-wiki/tiddlers/`. The filename is the title with slashes replaced by underscores. The file contains a minimal tiddler header (`title`, `type`) followed by the markdown body.
7. **Cleanup** – The temporary upload file is deleted.
8. **Response** – The server replies with JSON `{ success: true, title: "Case_Alpha/marketing/MyReport" }` which THEIA can display.

Because TWILLM watches the Documents case directory (`watch: true` in `twillm-wiki/tiddlers/vault-loader/tiddlywiki.files`), the newly created markdown appears instantly in the main wiki UI (`http://localhost:8080`).
