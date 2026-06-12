import "dotenv/config";

function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Variavel de ambiente ausente: ${name}`);
  return v;
}

function list(name: string): string[] {
  return (process.env[name] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export const config = {
  // Lazy: so exige o token quando a API REST e realmente usada (reindex).
  // A indexacao local via plugin (index:local) nao precisa de token.
  get figmaToken(): string {
    return required("FIGMA_TOKEN");
  },
  fileKeys: list("FIGMA_FILE_KEYS"),
  projectIds: list("FIGMA_PROJECT_IDS"),
  storePath: process.env.STORE_PATH ?? "./data/index.json",
  embedModel: process.env.EMBED_MODEL ?? "Xenova/multilingual-e5-small",
  topK: Number(process.env.TOP_K ?? 5),
};
