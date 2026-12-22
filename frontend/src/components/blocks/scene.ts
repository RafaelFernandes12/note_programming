// Cena do Excalidraw guardada no Content do bloco (formato compatível com .excalidraw).

export interface Scene {
  elements: any[];
  appState: Record<string, any>;
  files: Record<string, any>;
}

export function parseScene(content: string): Scene {
  try {
    const s = JSON.parse(content || "{}");
    return { elements: s.elements ?? [], appState: s.appState ?? {}, files: s.files ?? {} };
  } catch {
    return { elements: [], appState: {}, files: {} };
  }
}

export function serializeScene(s: Scene): string {
  const elements = s.elements.filter((e) => !e.isDeleted);
  // guarda só as imagens que ainda são usadas
  const used = new Set(elements.filter((e) => e.type === "image").map((e) => e.fileId));
  const files = Object.fromEntries(Object.entries(s.files ?? {}).filter(([id]) => used.has(id)));
  return JSON.stringify({ type: "excalidraw", version: 2, source: "notes-lab", elements, appState: s.appState, files });
}

export function sceneIsEmpty(content: string) {
  return parseScene(content).elements.filter((e) => !e.isDeleted).length === 0;
}
