import { config } from "./config.js";
import { resolveFileKeys, fetchFileChunks, type Chunk } from "./figma.js";
import { embed } from "./embeddings.js";
import { saveStore, type StoredItem } from "./store.js";

async function main() {
  const started = Date.now();
  const fileKeys = await resolveFileKeys();
  if (fileKeys.length === 0) {
    throw new Error(
      "Nenhum arquivo para indexar. Defina FIGMA_FILE_KEYS ou FIGMA_PROJECT_IDS no .env",
    );
  }
  console.log(`Indexando ${fileKeys.length} arquivo(s) da Figma...`);

  const chunks: Chunk[] = [];
  for (const key of fileKeys) {
    try {
      const c = await fetchFileChunks(key);
      console.log(`  ${key}: ${c.length} trecho(s)`);
      chunks.push(...c);
    } catch (err) {
      console.error(`  ${key}: FALHOU - ${(err as Error).message}`);
    }
  }

  if (chunks.length === 0) {
    throw new Error("Nenhum trecho de texto encontrado nos arquivos.");
  }

  console.log(`Gerando embeddings de ${chunks.length} trecho(s)...`);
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

  const secs = ((Date.now() - started) / 1000).toFixed(1);
  console.log(`Pronto. ${items.length} trecho(s) salvos em ${config.storePath} (${secs}s)`);
}

main().catch((err) => {
  console.error("Erro na reindexacao:", err);
  process.exit(1);
});
