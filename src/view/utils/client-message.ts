/* Copyright 2021, Milkdown by Mirone.*/
import { ResourceManager } from './resource-manager';
import { vscode } from './api';

function readFileAsBase64(file: File): Promise<string> {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.addEventListener(
            'load',
            () => {
                const raw = reader.result?.toString() ?? '';
                const comma = raw.indexOf(',');
                resolve(comma >= 0 ? raw.slice(comma + 1) : raw);
            },
            false,
        );
        reader.addEventListener(
            'error',
            () => {
                reject(reader.error ?? new Error(`Failed to read file: ${file.name}`));
            },
            false,
        );
        reader.readAsDataURL(file);
    });
}

export class ClientMessage {
    private static instance: ClientMessage;
    static get Instance() {
        if (!ClientMessage.instance) {
            ClientMessage.instance = new ClientMessage();
        }

        return ClientMessage.instance;
    }

    update = (content: string) => {
        vscode.postMessage({
            type: 'client-update',
            content,
        });
    };

    focus = () => {
        vscode.postMessage({
            type: 'client-focus',
        });
    };

    blur = () => {
        vscode.postMessage({
            type: 'client-blur',
        });
    };

    ready = () => {
        vscode.postMessage({
            type: 'client-ready',
        });
    };

    getResource = (url: string, requestId = ResourceManager.Instance.nextRequestId('res')) => {
        vscode.postMessage({
            type: 'client-get-resource',
            requestId,
            url,
        });
    };

    upload = async (file: File): Promise<string> => {
        const base64 = await readFileAsBase64(file);
        const requestId = ResourceManager.Instance.nextRequestId('upload');
        const pending = ResourceManager.Instance.trackUpload(requestId);
        vscode.postMessage({
            type: 'client-upload',
            requestId,
            url: file.name,
            base64,
        });
        return pending;
    };
}
