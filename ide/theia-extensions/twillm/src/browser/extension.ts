import { inject, injectable } from '@theia/core/shared/inversify';
import {
  FrontendApplicationContribution,
  FrontendApplication,
  ApplicationShell
} from '@theia/core/lib/browser';
import { WorkspaceService } from '@theia/workspace/lib/browser/workspace-service';
import { CommandContribution, CommandRegistry, ILogger } from '@theia/core/lib/common';
import { MenuContribution, MenuModelRegistry } from '@theia/core/lib/common/menu';
import { EditorManager } from '@theia/editor/lib/browser/editor-manager';
import { EditorWidget } from '@theia/editor/lib/browser/editor-widget';
import { Widget } from '@lumino/widgets';
import URI from '@theia/core/lib/common/uri';
import { CommonMenus } from '@theia/core/lib/browser/common-frontend-contribution';

const TWILLM_NS = 'twillm';
const WIKI_MENU = [...CommonMenus.VIEW, 'wiki'];

function getBasename(p: string): string {
  const parts = p.split(/[\\/]/);
  return parts[parts.length - 1];
}

function getCaseName(filePath: string): string {
  let idx = filePath.indexOf('/Wikis (snapshots)');
  if (idx === -1) {
    idx = filePath.indexOf('/Tiddlers (wiki)');
  }
  if (idx !== -1) {
    const parentDir = filePath.substring(0, idx);
    const parts = parentDir.split(/[\\/]/);
    return parts[parts.length - 1] || 'Case_Alpha';
  }
  const parts = filePath.split(/[\\/]/);
  if (parts.length >= 2) {
    return parts[parts.length - 2];
  }
  return 'Case_Alpha';
}

@injectable()
export class TwillmFrontendContribution implements FrontendApplicationContribution, CommandContribution, MenuContribution {

  private activeWikiPanels: Map<string, Widget> = new Map();

  constructor(
    @inject(WorkspaceService) private readonly workspaceService: WorkspaceService,
    @inject(EditorManager) private readonly editorManager: EditorManager,
    @inject(ApplicationShell) private readonly shell: ApplicationShell,
    @inject(ILogger) private readonly logger: ILogger
  ) {}

  onStart(app: FrontendApplication): void {

    this.editorManager.onActiveEditorChanged(async (widget: EditorWidget | undefined) => {
      if (!widget) return;
      const uri = widget.getResourceUri();
      if (!uri) return;
      const filePath = uri.path.toString();
      if (filePath.endsWith('.wiki.html')) {
        const base = getBasename(filePath);
        const docName = base.replace(/\.wiki\.html$/i, '');
        const caseName = getCaseName(filePath);
        await this.openWiki(docName, caseName);
      }
    });
  }
  
  private async getWikiPort(caseName: string): Promise<number> {
    try {
      const res = await fetch(`http://127.0.0.1:3210/api/twillm/wiki-port?case=${caseName}`);
      const data = await res.json();
      if (data.port > 0 && data.port < 65536) return data.port;
    } catch (e) { /* ignore */ }
    return 8080;
  }

  registerCommands(registry: CommandRegistry): void {
    registry.registerCommand(
      { id: `${TWILLM_NS}:ingest`, label: 'Ingest Document' },
      { execute: async (uri?: URI) => {
        let resourceUri = uri;
        if (!resourceUri) {
          const activeEditor = this.editorManager.activeEditor;
          if (activeEditor) {
            resourceUri = activeEditor.getResourceUri();
          }
        }
        if (!resourceUri) {
          this.logger.error('[TWILLM] No file selected for ingestion');
          return;
        }
        const filePath = resourceUri.path.toString();
        const caseName = getCaseName(filePath);
        await this.ingestDocument(filePath, caseName);
      }}
    );

    registry.registerCommand(
      { id: `${TWILLM_NS}:openWiki`, label: 'Open Companion Wiki' },
      { execute: async (uri?: URI) => {
        let resourceUri = uri;
        if (!resourceUri) {
          const activeEditor = this.editorManager.activeEditor;
          if (activeEditor) {
            resourceUri = activeEditor.getResourceUri();
          }
        }
        if (!resourceUri) {
          this.logger.error('[TWILLM] No file selected to open wiki');
          return;
        }
        const filePath = resourceUri.path.toString();
        const base = getBasename(filePath);
        const docName = base.replace(/\.(wiki\.html|pdf|docx|doc|xlsx|xls|pptx|csv|md|txt)$/i, '');
        const caseName = getCaseName(filePath);
        await this.openWiki(docName, caseName);
      }}
    );

    registry.registerCommand(
      { id: `${TWILLM_NS}:openCaseDashboard`, label: 'Open Case Dashboard Wiki' },
      { execute: async (uri?: URI) => {
        let resourceUri = uri;
        if (!resourceUri) {
          const activeEditor = this.editorManager.activeEditor;
          if (activeEditor) {
            resourceUri = activeEditor.getResourceUri();
          }
        }
        if (!resourceUri) {
          const ws = this.workspaceService.getWorkspaceRootUri(undefined);
          if (ws) resourceUri = new URI(ws.toString());
        }
        if (!resourceUri) {
          this.logger.error('[TWILLM] No active workspace selected');
          return;
        }
        const filePath = resourceUri.path.toString();
        const caseName = getCaseName(filePath);
        await this.openWiki('global', caseName);
      }}
    );

    registry.registerCommand(
      { id: `${TWILLM_NS}:openRagChat`, label: 'Open RAG Chat' },
      { execute: async () => { await this.openRagChat(); }}
    );
  }

  registerMenus(registry: MenuModelRegistry): void {
    registry.registerSubmenu(WIKI_MENU, 'Wiki');
    registry.registerMenuAction(WIKI_MENU, { commandId: `${TWILLM_NS}:ingest`, label: 'Ingest Document', order: '1' });
    registry.registerMenuAction(WIKI_MENU, { commandId: `${TWILLM_NS}:openWiki`, label: 'Open Companion Wiki', order: '2' });
    registry.registerMenuAction(WIKI_MENU, { commandId: `${TWILLM_NS}:openCaseDashboard`, label: 'Open Case Dashboard Wiki', order: '3' });
    registry.registerMenuAction(WIKI_MENU, { commandId: `${TWILLM_NS}:openRagChat`, label: 'RAG Chat', order: '4' });
  }

  async ingestDocument(filePath: string, caseName: string): Promise<void> {
    try {
      const res = await fetch('http://127.0.0.1:3210/api/twillm/ingest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ case: caseName, file: filePath })
      });
      const result = await res.json();
      if (result.success) {
        this.logger.info(`[TWILLM] Ingested ${getBasename(filePath)}`);
      } else {
        throw new Error(result.error || 'Ingest failed');
      }
    } catch (e: any) {
      this.logger.error(`[TWILLM] Ingest failed: ${e.message}`);
      throw e;
    }
  }

  async openWiki(docName: string, caseName: string): Promise<Widget> {
    try {
      await fetch('http://127.0.0.1:3210/api/twillm/switch-context', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ case: caseName, doc: docName })
      });
    } catch (e: any) {
      this.logger.error(`[TWILLM] Failed to switch wiki context: ${e.message}`);
    }

    for (const existingWidget of this.activeWikiPanels.values()) {
      existingWidget.close();
    }
    this.activeWikiPanels.clear();

    const port = await this.getWikiPort(caseName);
    
    // Wait for the dynamic TiddlyWiki server to bind to the port
    let isReady = false;
    for (let i = 0; i < 30; i++) {
      try {
        const check = await fetch(`http://127.0.0.1:${port}/`);
        if (check.ok || check.status === 404) {
          isReady = true;
          break;
        }
      } catch (e) {
        // Port not listening yet
      }
      await new Promise(resolve => setTimeout(resolve, 200));
    }
    if (!isReady) {
      this.logger.warn(`[TWILLM] Wiki server on port ${port} did not start in time.`);
    }

    const url = docName === 'global' ? `http://127.0.0.1:${port}/` : `http://127.0.0.1:${port}/#TableOfContents`;
    const panelKey = `${caseName}::${docName}`;
    
    const widget = new Widget();
    widget.id = `twillm-wiki-${caseName}-${docName}`;
    widget.title.label = docName === 'global' ? `${caseName} Dashboard` : `Wiki: ${docName}`;
    widget.title.caption = docName === 'global' ? `${caseName} Dashboard` : docName;
    widget.title.closable = true;
    widget.node.innerHTML = `
      <div class="wiki-panel" style="width: 100%; height: 100%;">
        <iframe src="${url}" style="width: 100%; height: 100%; border: none;"></iframe>
      </div>
    `;
    this.activeWikiPanels.set(panelKey, widget);
    widget.disposed.connect(() => { this.activeWikiPanels.delete(panelKey); });
    
    this.shell.addWidget(widget, { area: 'main' });
    this.shell.activateWidget(widget.id);
    return widget;
  }

  async openRagChat(): Promise<Widget> {
    let caseName = 'Case_Alpha';
    const activeEditor = this.editorManager.activeEditor;
    if (activeEditor) {
      const uri = activeEditor.getResourceUri();
      if (uri) {
        caseName = getCaseName(uri.path.toString());
      }
    }

    const panelKey = `${caseName}::rag-chat`;
    const existing = this.activeWikiPanels.get(panelKey);
    if (existing) {
      this.shell.activateWidget(existing.id);
      return existing;
    }

    const widget = new Widget();
    widget.id = `twillm-rag-chat-${caseName}`;
    widget.title.label = `RAG Chat (${caseName})`;
    widget.title.closable = true;
    widget.node.innerHTML = this.chatHtml(caseName);
    
    this.activeWikiPanels.set(panelKey, widget);
    widget.disposed.connect(() => { this.activeWikiPanels.delete(panelKey); });
    
    this.shell.addWidget(widget, { area: 'right' });
    this.shell.activateWidget(widget.id);
    return widget;
  }

  private chatHtml(currentCase: string): string {
    return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
  body { font-family: sans-serif; margin: 0; padding: 10px; background: var(--vscode-editor-background, #1e1e1e); color: var(--vscode-editor-foreground, #d4d4d4); }
  #log { height: 300px; overflow-y: auto; border: 1px solid #333; padding: 8px; margin-bottom: 8px; }
  .user { color: #4fc3f7; }
  .assistant { color: #a5d6a7; }
  .source { color: #ce9178; font-size: 11px; }
  #input { width: 100%; padding: 8px; box-sizing: border-box; }
  button { padding: 8px 12px; }
</style>
</head>
<body>
  <h3>RAG Chat (${currentCase})</h3>
  <div id="log"></div>
  <input id="input" placeholder="Ask about this case..." />
  <button id="send">Send</button>
<script>
  const log = document.getElementById('log');
  const input = document.getElementById('input');
  function append(role, text, sources) {
    const div = document.createElement('div');
    div.className = role;
    div.textContent = (role === 'user' ? 'You: ' : 'Assistant: ') + text;
    if (sources && sources.length) {
      const src = document.createElement('div');
      src.className = 'source';
      src.textContent = 'Sources: ' + sources.join(', ');
      div.appendChild(src);
    }
    log.appendChild(div);
    log.scrollTop = log.scrollHeight;
  }
  async function send() {
    const q = input.value.trim();
    if (!q) return;
    append('user', q, []);
    input.value = '';
    try {
      const res = await fetch('http://localhost:3210/api/twillm/query', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ case: '${currentCase}', query: q })
      });
      const data = await res.json();
      append('assistant', data.answer || JSON.stringify(data), data.sources);
    } catch (e) {
      append('assistant', 'Error: ' + e.message, []);
    }
  }
  document.getElementById('send').onclick = send;
  input.onkeydown = (e) => { if (e.key === 'Enter') send(); };
</script>
</body>
</html>`;
  }
}

export default TwillmFrontendContribution;
