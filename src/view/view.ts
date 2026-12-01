import { ClientMessage } from './utils/client-message';
import { EditorManager } from './editor-manager';
import { ResourceManager } from './utils/resource-manager';
import { mermaidPele } from '@milkdown/plugin-mermaid-pele';

function main() {
    const message = ClientMessage.Instance;
    const editor = new EditorManager(message, mermaidPele);

    void editor.create();

    window.addEventListener('message', (event) => {
        const data = event.data;
        switch (data.type) {
            case 'update': {
                editor.update(data.text);
                return;
            }
            case 'resource-response': {
                ResourceManager.Instance.resolve(data.origin, data.result);
                return;
            }
            case 'upload-response': {
                ResourceManager.Instance.resolveUpload(data);
                return;
            }
        }
    });
}

main();
