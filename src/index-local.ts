import { readFile } from "node:fs/promises";
import { config } from "./config.js";
import { embed } from "./embeddings.js";
import { saveStore, type StoredItem } from "./store.js";
import type { Chunk } from "./figma.js";

/** Link direto pro frame. Em URL o node-id usa "-" no lugar de ":". */
function deepLink(fileKey: string, fileName: string, nodeId: string): string {
  if (!fileKey) return "";
  const node = encodeURIComponent(nodeId.replace(/:/g, "-"));
  return `https://www.figma.com/design/${fileKey}/${encodeURIComponent(fileName)}?node-id=${node}`;
}

/**
 * Indexa um dump JSON gerado pelo plugin do Figma (figma-plugin/), sem usar a
 * API REST. Util quando a cota REST da Figma esta esgotada ou o plano nao
 * permite leitura programatica do arquivo.
 *
 * Em Dev Mode o plugin nao consegue ler `figma.fileKey`, entao os links saem
 * vazios. Passe a fileKey como 2o argumento (esta na URL do arquivo:
 * figma.com/design/<FILE_KEY>/...) que os links sao reconstruidos aqui.
 *
 * Uso: npm run index:local <figma-chunks.json> [FILE_KEY]
 */
async function main() {
  const path = process.argv[2];
  const fileKeyArg = process.argv[3];
  if (!path) {
    throw new Error(
      "Informe o arquivo: npm run index:local <figma-chunks.json> [FILE_KEY]",
    );
  }

  const raw = await readFile(path, "utf8");
  const chunks = JSON.parse(raw) as Chunk[];
  if (!Array.isArray(chunks) || chunks.length === 0) {
    throw new Error("JSON vazio ou em formato invalido (esperava um array de chunks).");
  }

  // Reconstroi fileKey/link/id quando vieram vazios (caso Dev Mode).
  if (fileKeyArg) {
    let fixed = 0;
    for (const c of chunks) {
      if (!c.fileKey) {
        c.fileKey = fileKeyArg;
        c.id = `${fileKeyArg}:${c.nodeId}`;
        c.link = deepLink(fileKeyArg, c.fileName, c.nodeId);
        fixed++;
      }
    }
    if (fixed) console.log(`fileKey aplicada em ${fixed} trecho(s); links reconstruidos.`);
  }

  console.log(`Indexando ${chunks.length} trecho(s) do dump local...`);
  const vectors = await embed(
    chunks.map((c) => c.text),
    "passage",
  );

  const items: StoredItem[] = chunks.map((c, i) => ({ ...c, vector: vectors[i] }));
  await saveStore(config.storePath, {
    model: config.embedModel,
    builtAt: new Date().toISOString(),
    items,
  });

  console.log(`Pronto. ${items.length} trecho(s) salvos em ${config.storePath}`);
}

main().catch((err) => {
  console.error("Erro na indexacao local:", err);
  process.exit(1);
});
