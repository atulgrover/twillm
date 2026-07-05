#!/usr/bin/env node

const path = require('path');
const fs = require('fs');
const cp = require('child_process');
const { createWatcher, ingestFile } = require('./lib/watcher');
const { WikiServer } = require('./lib/wiki-server');
const { WindowList } = require('./lib/window-list');
const { readIndex, writeIndex, upsertDocument } = require('./lib/indexer');
const { query } = require('./lib/rag');
const { buildSnapshot } = require('./lib/snapshot');
const { migrateLegacyTheoData } = require('./lib/migrate');

const HELP = `Usage: twillm <case-path>

Options:
  --watch-all    Watch all case directories under <case-path> (or /Documents/)
  --list         List cases in parent dir
  --ingest FILE  Ingest a single file immediately
  --query TEXT   Run RAG query via Ollama
  --switch NAME  Switch case
  -h, --help     Show help
`;

async function main() {
    const argv = process.argv.slice(2);
    let caseArg = null;
    let watchAll = false;
    let command = null;
    let commandArg = null;

    for (let i = 0; i < argv.length; i++) {
        if (argv[i] === '--help' || argv[i] === '-h') {
            process.stdout.write(HELP);
            process.exit(0);
        } else if (argv[i] === '--watch-all') {
            watchAll = true;
        } else if (argv[i] === '--list') {
            command = 'list';
        } else if (argv[i] === '--ingest') {
            command = 'ingest';
            commandArg = argv[++i];
        } else if (argv[i] === '--query') {
            command = 'query';
            commandArg = argv[++i];
        } else if (argv[i] === '--switch') {
            command = 'switch';
            commandArg = argv[++i];
        } else if (!argv[i].startsWith('-')) {
            caseArg = argv[i];
        }
    }

    if (command === 'list') {
        const parent = caseArg || path.join(process.env.HOME || '', 'Documents');
        const dirs = fs.readdirSync(parent).filter(f => {
            const p = path.join(parent, f);
            return fs.statSync(p).isDirectory() && !f.startsWith('.');
        });
        console.log(dirs.join('\n'));
        process.exit(0);
    }

    if (command === 'switch') {
        console.log(`Switch to ${commandArg} not yet implemented in this sketch`);
        process.exit(0);
    }

    const docsRoot = path.resolve(caseArg || path.join(process.env.HOME || '', 'Documents'));

    if (watchAll) {
        await runWatchAll(docsRoot);
        return;
    }

    // Single case mode
    const caseDir = fs.realpathSync(caseArg || process.cwd());
    migrateLegacyTheoData(caseDir);
    if (!fs.existsSync(path.join(caseDir, 'Tiddlers (wiki)'))) {
        fs.mkdirSync(path.join(caseDir, 'Tiddlers (wiki)', 'tiddlers'), { recursive: true });
    }

    const wikiServer = new WikiServer(caseDir, 8080);
    const windowList = new WindowList();

    if (command === 'ingest' && commandArg) {
        console.log(`[twillm] Ingesting ${commandArg}...`);
        const result = await ingestFile(caseDir, commandArg);
        if (result) {
            console.log(`[twillm] Ingested ${result.sections} sections`);
            wikiServer.start();
            console.log(`[twillm] Wiki: ${wikiServer.url()}`);
        }
        process.exit(result ? 0 : 1);
    }

    if (command === 'query') {
        const result = await query(caseDir, commandArg || 'Hello');
        console.log(JSON.stringify(result, null, 2));
        process.exit(0);
    }

    // Normal watch mode
    console.log(`[twillm] case: ${path.basename(caseDir)}`);
    console.log(`[twillm] watching: ${caseDir}`);

    const watcher = createWatcher(caseDir, {
        async onFileChange(filePath) {
            console.log(`[twillm] ingesting ${path.relative(caseDir, filePath)}`);
            const result = await ingestFile(caseDir, filePath);
            if (result && result.sections > 0) {
                const docName = path.basename(filePath, path.extname(filePath));
                try {
                    buildSnapshot(caseDir, docName);
                } catch (e) {
                    console.error('[Snapshot]', e.message);
                }
            }
        }
    });

    const port = await wikiServer.findFreePort(8080);
    wikiServer.port = port;
    wikiServer.start();
    console.log(`[twillm] wiki: ${wikiServer.url()}`);

    const index = readIndex(caseDir);
    console.log(`[twillm] indexed ${index.documents.length} documents`);

    // Bootstrap: scan existing files
    const docExts = ['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.csv', '.md', '.txt'];
    function scanDir(dir) {
        const files = fs.readdirSync(dir);
        files.forEach(file => {
            const filePath = path.join(dir, file);
            const stat = fs.statSync(filePath);
            const lowerFile = file.toLowerCase();
            const isDoc = docExts.includes(path.extname(file).toLowerCase()) || lowerFile.endsWith('.wiki.html');
            if (stat.isDirectory()) {
                if (!file.startsWith('.')) scanDir(filePath);
            } else if (isDoc) {
                const relative = path.relative(caseDir, filePath);
                const alreadyIndexed = index.documents.some(d => d.filename === relative);
                if (!alreadyIndexed) {
                    console.log(`[twillm] bootstrapping ${relative}`);
                    ingestFile(caseDir, filePath);
                }
            }
        });
    }
    scanDir(caseDir);

    const { startApiServer } = require('./lib/api-server');
    const apiServer = startApiServer(path.dirname(caseDir), 3210, wikiServer);

    process.on('SIGINT', () => {
        console.log('\n[twillm] shutting down');
        watcher.close();
        wikiServer.stop();
        apiServer.close();
        process.exit(0);
    });
}

async function runWatchAll(docsRoot) {
    console.log(`[twillm] watch-all mode: ${docsRoot}`);

    const caseDirs = fs.readdirSync(docsRoot).filter(f => {
        const p = path.join(docsRoot, f);
        return fs.statSync(p).isDirectory() && !f.startsWith('.');
    });

    console.log(`[twillm] found cases: ${caseDirs.join(', ')}`);

    const wikiServers = new Map();
    const watchers = new Map();
    const indexes = new Map();
    const allocatedPorts = new Set();

    // Initialize the global twillm-wiki
    const twillmWikiDir = path.join(__dirname, 'twillm-wiki');
    if (fs.existsSync(twillmWikiDir)) {
        fs.rmSync(twillmWikiDir, { recursive: true, force: true });
    }
    fs.cpSync(path.join(__dirname, 'template-wiki'), twillmWikiDir, { recursive: true });

    const tiddlersDir = path.join(twillmWikiDir, 'tiddlers');
    if (!fs.existsSync(tiddlersDir)) {
        fs.mkdirSync(tiddlersDir, { recursive: true });
    }

    // Ensure active-bag directory exists as a fallback directory
    const activeBagPath = path.join(tiddlersDir, 'active-bag');
    if (!fs.existsSync(activeBagPath)) {
        fs.mkdirSync(activeBagPath, { recursive: true });
    }

    // Setup tiddlywiki.files loader pointing to ../active-bag
    const vaultLoaderDir = path.join(tiddlersDir, 'vault-loader');
    if (!fs.existsSync(vaultLoaderDir)) {
        fs.mkdirSync(vaultLoaderDir, { recursive: true });
    }
    const tiddlywikiFilesPath = path.join(vaultLoaderDir, 'tiddlywiki.files');
    const tiddlywikiFilesContent = {
        directories: [
            {
                path: "../active-bag",
                filesRegExp: "^.*\\.(md|tid)$",
                isTiddlerFile: true,
                searchSubdirectories: true,
                dynamicStore: {
                    saveFilter: "[!is[system]]",
                    watch: true,
                    debounce: 400
                },
                fields: {}
            }
        ]
    };
    fs.writeFileSync(tiddlywikiFilesPath, JSON.stringify(tiddlywikiFilesContent, null, '\t'), 'utf8');

    // Start a single global WikiServer
    const globalWiki = new WikiServer(twillmWikiDir, 0); // 0 = find free port
    const globalPort = await globalWiki.findFreePort(8080);
    globalWiki.port = globalPort;
    await globalWiki.start();
    console.log(`[twillm] global wiki: ${globalWiki.url()}`);

    wikiServers.set('global', globalWiki);

    // Initialize indexes and bootstrap scan for each case
    const docExts = ['.pdf', '.docx', '.doc', '.xlsx', '.xls', '.pptx', '.csv', '.md', '.txt'];
    for (const caseName of caseDirs) {
        const caseDir = path.join(docsRoot, caseName);
        migrateLegacyTheoData(caseDir);
        if (!fs.existsSync(path.join(caseDir, 'Tiddlers (wiki)'))) {
            fs.mkdirSync(path.join(caseDir, 'Tiddlers (wiki)', 'tiddlers'), { recursive: true });
        }
        const index = readIndex(caseDir);
        indexes.set(caseDir, index);

        // Bootstrap: scan for pre-existing documents to index
        async function scanDir(dir) {
            const files = fs.readdirSync(dir);
            for (const file of files) {
                const filePath = path.join(dir, file);
                const stat = fs.statSync(filePath);
                const lowerFile = file.toLowerCase();
                const isDoc = docExts.includes(path.extname(file).toLowerCase()) || lowerFile.endsWith('.wiki.html');
                if (stat.isDirectory()) {
                    if (!file.startsWith('.')) await scanDir(filePath);
                } else if (isDoc) {
                    const relative = path.relative(caseDir, filePath);
                    const docName = filePath.toLowerCase().endsWith('.wiki.html') ? path.basename(filePath, '.wiki.html') : path.basename(filePath, path.extname(filePath));
                    const snapshotPath = path.join(caseDir, 'Wikis (snapshots)', docName + '.wiki.html');
                    const alreadyIndexed = index.documents.some(d => d.filename === relative);
                    if (!alreadyIndexed) {
                        console.log(`[twillm] bootstrapping ${caseName}/${relative}`);
                        try {
                            await ingestFile(caseDir, filePath);
                            buildSnapshot(caseDir, docName);
                        } catch (e) {
                            console.error(`[twillm] Failed to bootstrap ${caseName}/${relative}:`, e.message);
                        }
                    } else if (!fs.existsSync(snapshotPath)) {
                        console.log(`[twillm] building missing snapshot for ${caseName}/${relative}`);
                        try {
                            buildSnapshot(caseDir, docName);
                        } catch (e) {
                            console.error(`[twillm] Failed to build snapshot for ${caseName}/${relative}:`, e.message);
                        }
                    }
                }
            }
        }
        await scanDir(caseDir);
    }

    // Watch each case directory
    for (const caseName of caseDirs) {
        const caseDir = path.join(docsRoot, caseName);
        const watcher = createWatcher(caseDir, {
            async onFileChange(filePath) {
                const relative = path.relative(caseDir, filePath);
                console.log(`[twillm] ingesting ${caseName}/${relative}`);
                const result = await ingestFile(caseDir, filePath);
                if (result && result.sections > 0) {
                    const docName = filePath.toLowerCase().endsWith('.wiki.html') ? path.basename(filePath, '.wiki.html') : path.basename(filePath, path.extname(filePath));
                    try {
                        buildSnapshot(caseDir, docName);
                    } catch (e) {
                        console.error('[Snapshot]', e.message);
                    }
                }
            }
        });
        watchers.set(caseName, watcher);
    }

    // Watch template-wiki/empty.html for automatic deconstruction/sync
    const templateHtmlPath = path.join(__dirname, 'template-wiki', 'empty.html');
    if (fs.existsSync(templateHtmlPath)) {
        const { syncTemplate } = require('./lib/template-tool');
        const chokidar = require('chokidar');
        const templateWatcher = chokidar.watch(templateHtmlPath, { persistent: true, ignoreInitial: true });
        
        templateWatcher.on('change', async () => {
            console.log(`[twillm] Detected change in template-wiki/empty.html! Automatically deconstructing/syncing...`);
            try {
                await syncTemplate(templateHtmlPath);
                
                // Copy the updated template tiddlers to the active twillm-wiki/tiddlers folder
                const srcTidDir = path.join(__dirname, 'template-wiki', 'tiddlers');
                const destTidDir = path.join(twillmWikiDir, 'tiddlers');
                if (fs.existsSync(srcTidDir)) {
                    const files = fs.readdirSync(srcTidDir);
                    for (const f of files) {
                        const srcF = path.join(srcTidDir, f);
                        const destF = path.join(destTidDir, f);
                        if (fs.statSync(srcF).isFile()) {
                            fs.copyFileSync(srcF, destF);
                        }
                    }
                }
                
                // Reboot global TiddlyWiki to hot-reload styles/config
                console.log('[twillm] Hot-reloading global wiki with new template config...');
                await globalWiki.stop();
                await globalWiki.start();
                console.log(`[twillm] Global wiki restarted successfully on port ${globalWiki.port}.`);
            } catch (e) {
                console.error('[twillm] Automatic template sync failed:', e.message);
            }
        });
        
        watchers.set('template-wiki-empty', templateWatcher);
    }

    const { startApiServer } = require('./lib/api-server');
    const apiServer = startApiServer(docsRoot, 3210, globalWiki);

    console.log(`[twillm] watching ${watchers.size} directories/files for changes...`);

    process.on('SIGINT', () => {
        console.log('\n[twillm] shutting down');
        watchers.forEach(w => w.close());
        wikiServers.forEach(w => w.stop());
        apiServer.close();
        process.exit(0);
    });
}

main().catch(err => {
    console.error(err);
    process.exit(1);
});
