import { editorViewCtx, parserCtx } from '@milkdown/kit/core';
import { vscodeDark, vscodeLight } from '@uiw/codemirror-theme-vscode';
import {
    withDiagramLanguages,
    withMermaidDestroyPreview,
    withMermaidHasPreview,
    withMermaidPreview,
} from '@milkdown/plugin-mermaid-pele';
import type { ClientMessage } from './utils/client-message';
import { Crepe } from '@milkdown/crepe';
import type { Editor } from '@milkdown/kit/core';
import type { MilkdownPlugin } from '@milkdown/kit/ctx';
import { ResourceManager } from './utils/resource-manager';
import { Slice } from '@milkdown/kit/prose/model';
import { languages } from '@codemirror/language-data';
import { useListener } from './editor-config/listener';
import { vscode } from './utils/api';

function usesDarkTheme() {
    const { classList } = document.body;
    if (classList.contains('vscode-light') || classList.contains('vscode-high-contrast-light')) {
        return false;
    }
    return classList.contains('vscode-dark') || classList.contains('vscode-high-contrast');
}

export class EditorManager {
    private editor: Editor | null = null;
    constructor(
        private message: ClientMessage,
        private readonly plugins: MilkdownPlugin | MilkdownPlugin[] = [],
    ) {}

    create = async () => {
        const state = vscode.getState();
        const crepe = new Crepe({
            root: '#app',
            defaultValue: state?.text || '',
            featureConfigs: {
                [Crepe.Feature.CodeMirror]: {
                    theme: usesDarkTheme() ? vscodeDark : vscodeLight,
                    languages: withDiagramLanguages(languages),
                    hasPreview: withMermaidHasPreview(),
                    renderPreview: withMermaidPreview(),
                    onDestroyPreview: withMermaidDestroyPreview(),
                    previewOnlyByDefault: true,
                    searchPlaceholder: 'Buscar linguagem',
                    noResultText: 'Linguagem não encontrada',
                    copyText: 'Copiar código',
                    previewLabel: 'Prévia',
                    previewToggleText: (previewOnly) => (previewOnly ? 'Editar código' : 'Ocultar código'),
                },
                [Crepe.Feature.ImageBlock]: {
                    proxyDomURL: (originalUrl) => {
                        if (originalUrl.length === 0) {
                            return '';
                        }
                        const cached = ResourceManager.Instance.getCached(originalUrl);
                        if (cached) {
                            return cached;
                        }
                        const promise = ResourceManager.Instance.add(originalUrl);
                        this.message.getResource(originalUrl);
                        return promise;
                    },
                    onUpload: async (file) => this.message.upload(file),
                },
            },
        });
        useListener(crepe, this.message);
        const { editor } = crepe;
        editor.use(this.plugins);

        await crepe.create();

        this.editor = editor;

        return editor;
    };

    update = (markdown: string): boolean => {
        if (!this.editor) return false;
        const text = vscode.getState()?.text;
        if (typeof markdown !== 'string' || text === markdown) return false;

        return this.editor.action((ctx) => {
            const view = ctx.get(editorViewCtx);
            const parser = ctx.get(parserCtx);

            const doc = parser(markdown);
            if (!doc) {
                return false;
            }
            const state = view.state;
            view.dispatch(state.tr.replace(0, state.doc.content.size, new Slice(doc.content, 0, 0)));
            vscode.setState({ text: markdown });
            return true;
        });
    };
}
