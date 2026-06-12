// Docs Extractor — roda DENTRO do Figma (app desktop), nao usa a API REST.
// Varre todas as paginas e, em cada uma, os nodes de primeiro nivel (frames).
// Para cada frame junta todo o texto descendente e monta um "chunk" no mesmo
// formato que o pipeline de indexacao espera (igual ao fetchFileChunks do REST).
//
// Roda em modo design E em Dev Mode (read-only imposto pela Figma). SOMENTE LE:
// nao ha nenhuma chamada de escrita da API de plugin neste arquivo.
//
// Saida: um JSON que voce baixa/copia e passa pro `npm run index:local`.

/** Junta recursivamente todo o texto sob um node. */
function gatherText(node) {
  const parts = [];
  if (node.type === "TEXT" && node.characters) parts.push(node.characters);
  if ("children" in node) {
    for (const child of node.children) parts.push(...gatherText(child));
  }
  return parts;
}

/** Link direto pro frame. Em URL o node-id usa "-" no lugar de ":". */
function deepLink(fileKey, fileName, nodeId) {
  const node = encodeURIComponent(nodeId.replace(/:/g, "-"));
  const name = encodeURIComponent(fileName);
  return fileKey
    ? `https://www.figma.com/design/${fileKey}/${name}?node-id=${node}`
    : "";
}

console.log("[Docs Extractor] plugin iniciou. editorType =", figma.editorType);

async function main() {
  // Abre a UI PRIMEIRO, pra dar feedback imediato. Em arquivos grandes o
  // loadAllPagesAsync abaixo pode demorar; sem isso a janela so apareceria no
  // final e pareceria travado.
  try {
    figma.showUI(__html__, { width: 460, height: 520 });
    console.log("[Docs Extractor] UI aberta.");
  } catch (e) {
    console.error("[Docs Extractor] falha ao abrir UI:", e);
  }

  try {
    figma.ui.postMessage({ status: "Carregando páginas do arquivo…" });

    // Em Dev Mode a Figma carrega so a pagina atual; isso garante que todas as
    // paginas estejam carregadas antes de varrer (no-op em modo design). Leitura.
    if (typeof figma.loadAllPagesAsync === "function") {
      await figma.loadAllPagesAsync();
    }

    const fileKey = figma.fileKey || ""; // vazio em arquivos locais/nao-salvos
    const fileName = figma.root.name;
    const pages = figma.root.children;
    figma.ui.postMessage({
      status: `Lendo ${pages.length} página(s)…`,
    });

    const chunks = [];
    for (const page of pages) {
      // children de uma PAGE = nodes de primeiro nivel (frames, grupos, etc.)
      for (const frame of page.children) {
        const text = gatherText(frame).join("\n").trim();
        if (text.length < 2) continue; // pula frames puramente visuais
        chunks.push({
          id: `${fileKey}:${frame.id}`,
          fileKey,
          fileName,
          pageName: page.name,
          frameName: frame.name,
          nodeId: frame.id,
          text,
          link: deepLink(fileKey, fileName, frame.id),
        });
      }
    }

    const json = JSON.stringify(chunks, null, 2);
    console.log("[Docs Extractor] extraidos", chunks.length, "trechos de", fileName);
    figma.ui.postMessage({ count: chunks.length, fileName, json });
  } catch (err) {
    console.error("[Docs Extractor] erro:", err);
    figma.ui.postMessage({
      error: String((err && err.message) || err),
    });
  }
}

figma.ui.onmessage = (msg) => {
  if (msg.type === "close") figma.closePlugin();
};

main();
