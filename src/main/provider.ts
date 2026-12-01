import * as vscode from 'vscode';
import { basename, extname } from 'path';
import { getHtmlTemplateForWebView } from './template.html';
import { registerCommand } from './register-command';

function sanitizeFileName(rawName: string): string {
    const base = basename(rawName || '').trim();
    if (!base) return 'image.png';
    const ext = extname(base);
    const stem = ext ? base.slice(0, -ext.length) : base;
    const safeStem = stem.replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^-+|-+$/g, '') || 'image';
    const safeExt = ext.replace(/[^a-zA-Z0-9.]+/g, '');
    return `${safeStem}${safeExt}`;
}

export class MilkdownEditorProvider implements vscode.CustomTextEditorProvider {
    public static readonly viewType = 'milkdown.editor';
    public static register(context: vscode.ExtensionContext): vscode.Disposable {
        registerCommand(MilkdownEditorProvider.viewType);

        const provider = new MilkdownEditorProvider(context);
        return vscode.window.registerCustomEditorProvider(MilkdownEditorProvider.viewType, provider, {
            webviewOptions: {
                retainContextWhenHidden: true,
            },
        });
    }

    private static getHtmlForWebview(context: vscode.ExtensionContext, webview: vscode.Webview): string {
        return getHtmlTemplateForWebView(webview, context.extensionUri);
    }

    constructor(private readonly context: vscode.ExtensionContext) {}

    private clientIsFocus = false;

    public async resolveCustomTextEditor(
        document: vscode.TextDocument,
        webviewPanel: vscode.WebviewPanel,
    ): Promise<void> {
        webviewPanel.webview.options = {
            enableScripts: true,
            localResourceRoots: this.getLocalResourceRoots(document),
        };
        webviewPanel.webview.html = MilkdownEditorProvider.getHtmlForWebview(this.context, webviewPanel.webview);

        webviewPanel.onDidChangeViewState((e) => {
            void vscode.commands.executeCommand('setContext', 'milkdown.active', e.webviewPanel.active);
        });

        const updateWebview = () => {
            const text = document.getText();
            void webviewPanel.webview.postMessage({
                type: 'update',
                text,
            });
        };

        const changeDocumentSubscription = vscode.workspace.onDidChangeTextDocument((e) => {
            if (e.document.uri.toString() === document.uri.toString() && !this.clientIsFocus) {
                updateWebview();
            }
        });

        webviewPanel.onDidDispose(() => {
            changeDocumentSubscription.dispose();
            void vscode.commands.executeCommand('setContext', 'milkdown.active', false);
        });

        webviewPanel.webview.onDidReceiveMessage(async (e) => {
            switch (e.type) {
                case 'client-update':
                    if (webviewPanel.active && webviewPanel.visible) {
                        const nextMarkdown = e.content;
                        await this.updateDocument(document, nextMarkdown);
                    }
                    return;
                case 'client-focus':
                    this.clientIsFocus = true;
                    void vscode.commands.executeCommand('setContext', 'milkdown.active', true);
                    return;
                case 'client-blur':
                    this.clientIsFocus = false;
                    void vscode.commands.executeCommand('setContext', 'milkdown.active', false);
                    return;
                case 'client-ready':
                    updateWebview();
                    return;
                case 'client-get-resource': {
                    const transformedUri = await this.getResourceUri(webviewPanel.webview, document, e.url);
                    void webviewPanel.webview.postMessage({
                        type: 'resource-response',
                        requestId: e.requestId,
                        origin: e.url,
                        result: transformedUri,
                    });
                    return;
                }
                case 'client-upload': {
                    try {
                        const savedPath = await this.uploadFile(document, e.base64, e.url);
                        const transformedUri = await this.getResourceUri(webviewPanel.webview, document, savedPath);
                        void webviewPanel.webview.postMessage({
                            type: 'upload-response',
                            requestId: e.requestId,
                            origin: e.url,
                            savedPath,
                            result: transformedUri,
                        });
                        void webviewPanel.webview.postMessage({
                            type: 'resource-response',
                            requestId: e.requestId,
                            origin: savedPath,
                            result: transformedUri,
                        });
                    } catch (err) {
                        const message = err instanceof Error ? err.message : String(err);
                        void webviewPanel.webview.postMessage({
                            type: 'upload-response',
                            requestId: e.requestId,
                            origin: e.url,
                            error: message,
                        });
                    }
                    return;
                }
            }
        });
    }

    private getLocalResourceRoots(document: vscode.TextDocument): vscode.Uri[] {
        const roots: vscode.Uri[] = [this.context.extensionUri];
        const seen = new Set(roots.map((uri) => uri.toString()));
        const addRoot = (uri: vscode.Uri | undefined) => {
            if (!uri) return;
            const key = uri.toString();
            if (seen.has(key)) return;
            seen.add(key);
            roots.push(uri);
        };

        for (const folder of vscode.workspace.workspaceFolders ?? []) {
            addRoot(folder.uri);
        }

        if (document.uri.scheme !== 'untitled') {
            addRoot(vscode.Uri.joinPath(document.uri, '..'));
        }

        return roots;
    }

    private getDocumentBaseDir(document: vscode.TextDocument): vscode.Uri | undefined {
        if (document.uri.scheme !== 'untitled') {
            return vscode.Uri.joinPath(document.uri, '..');
        }
        return vscode.workspace.workspaceFolders?.[0]?.uri;
    }

    private async updateDocument(document: vscode.TextDocument, nextMarkdown: string) {
        const text = document.getText();
        if (text === nextMarkdown) return;

        const edit = new vscode.WorkspaceEdit();
        edit.replace(document.uri, new vscode.Range(0, 0, document.lineCount, 0), nextMarkdown);
        await vscode.workspace.applyEdit(edit);
    }

    private async uriExists(uri: vscode.Uri): Promise<boolean> {
        try {
            await vscode.workspace.fs.stat(uri);
            return true;
        } catch {
            return false;
        }
    }

    private async getResourceUri(webview: vscode.Webview, document: vscode.TextDocument, url: string): Promise<string> {
        const trimmed = (url ?? '').trim();
        if (!trimmed || /^[a-z][a-z0-9+.-]*:/i.test(trimmed)) {
            return url;
        }

        const parsed = vscode.Uri.parse(`markdown-link:${trimmed}`);
        const workspaceFolder = vscode.workspace.getWorkspaceFolder(document.uri);
        const docDir = this.getDocumentBaseDir(document);

        if (trimmed.startsWith('/') && workspaceFolder) {
            const rootUri = vscode.Uri.joinPath(workspaceFolder.uri, parsed.path.slice(1)).with({
                fragment: parsed.fragment,
                query: parsed.query,
            });
            return webview.asWebviewUri(rootUri).toString(true);
        }

        if (docDir) {
            const relPath = parsed.path;
            const docRelativeUri = vscode.Uri.joinPath(docDir, relPath).with({
                fragment: parsed.fragment,
                query: parsed.query,
            });
            if (!workspaceFolder || (await this.uriExists(docRelativeUri))) {
                return webview.asWebviewUri(docRelativeUri).toString(true);
            }
            const workspaceRelativeUri = vscode.Uri.joinPath(workspaceFolder.uri, relPath).with({
                fragment: parsed.fragment,
                query: parsed.query,
            });
            if (await this.uriExists(workspaceRelativeUri)) {
                return webview.asWebviewUri(workspaceRelativeUri).toString(true);
            }
            return webview.asWebviewUri(docRelativeUri).toString(true);
        }

        return url;
    }

    private async resolveUniqueFileUri(
        dirUri: vscode.Uri,
        fileName: string,
    ): Promise<{ uri: vscode.Uri; fileName: string }> {
        const ext = extname(fileName);
        const stem = ext ? fileName.slice(0, -ext.length) : fileName;
        let counter = 0;
        while (counter < 1000) {
            const candidateName = counter === 0 ? fileName : `${stem}-${counter}${ext}`;
            const candidateUri = vscode.Uri.joinPath(dirUri, candidateName);
            if (!(await this.uriExists(candidateUri))) {
                return { uri: candidateUri, fileName: candidateName };
            }
            counter += 1;
        }
        const fallbackName = `${stem}-${Date.now()}${ext}`;
        return {
            uri: vscode.Uri.joinPath(dirUri, fallbackName),
            fileName: fallbackName,
        };
    }

    private async uploadFile(document: vscode.TextDocument, base64: string, rawName: string): Promise<string> {
        const targetDir = this.getDocumentBaseDir(document);
        if (!targetDir) {
            throw new Error('Cannot save uploaded image without a saved document or open workspace.');
        }
        const safeName = sanitizeFileName(rawName);
        const { uri, fileName } = await this.resolveUniqueFileUri(targetDir, safeName);
        const content = Buffer.from(base64, 'base64');
        await vscode.workspace.fs.writeFile(uri, content);
        return fileName;
    }
}
