import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { config } from "./config.js";
import { loadStore, search, type Store } from "./store.js";
import { embedOne } from "./embeddings.js";

// IMPORTANTE: em stdio, stdout e exclusivo do protocolo MCP.
// Todo log vai para stderr (console.error), nunca console.log.

let store: Store | null = null;
async function getStore(): Promise<Store | null> {
  if (store) return store;
  try {
    store = await loadStore(config.storePath);
    console.error(
      `[figma-docs] indice carregado: ${store.items.length} trechos (${store.builtAt})`,
    );
  } catch {
    console.error(
      `[figma-docs] indice nao encontrado em ${config.storePath}. Rode "npm run reindex".`,
    );
  }
  return store;
}

const server = new McpServer(
  { name: "figma-docs", version: "0.1.0" },
  {
    instructions:
      "Use a ferramenta buscar_documentacao sempre que precisar de regras de " +
      "negocio, fluxos, decisoes de produto ou qualquer documentacao interna da " +
      "empresa. A fonte da verdade dessa documentacao mora no Figma e foi indexada " +
      "aqui. Prefira consultar antes de assumir como uma regra funciona.",
  },
);

server.registerTool(
  "buscar_documentacao",
  {
    title: "Buscar documentacao no Figma",
    description:
      "Busca semantica nas regras de negocio e documentacao interna da empresa " +
      "armazenadas no Figma. Use quando tiver duvida sobre como uma regra, fluxo " +
      "ou funcionalidade deve se comportar. Retorna os trechos mais relevantes " +
      "com link direto pro frame na Figma.",
    inputSchema: {
      query: z
        .string()
        .describe("O que voce quer saber, em linguagem natural (pode ser em portugues)."),
      limit: z
        .number()
        .int()
        .min(1)
        .max(20)
        .optional()
        .describe("Quantos resultados retornar (padrao definido por TOP_K)."),
    },
  },
  async ({ query, limit }) => {
    const s = await getStore();
    if (!s) {
      return {
        content: [
          {
            type: "text" as const,
            text: "Indice ainda nao foi gerado. Rode `npm run reindex` no servidor.",
          },
        ],
      };
    }

    const qVec = await embedOne(query, "query");
    const hits = search(s, qVec, limit ?? config.topK);

    if (hits.length === 0) {
      return {
        content: [{ type: "text" as const, text: "Nenhum trecho relevante encontrado." }],
      };
    }

    const body = hits
      .map((h, i) => {
        const { chunk, score } = h;
        return [
          `### ${i + 1}. ${chunk.pageName} > ${chunk.frameName} (relevancia ${score.toFixed(2)})`,
          `Arquivo: ${chunk.fileName}`,
          `Link: ${chunk.link}`,
          "",
          chunk.text,
        ].join("\n");
      })
      .join("\n\n---\n\n");

    return { content: [{ type: "text" as const, text: body }] };
  },
);

async function main() {
  await getStore(); // pre-carrega e valida
  const transport = new StdioServerTransport();
  await server.connect(transport);
  console.error("[figma-docs] servidor MCP no ar (stdio).");
}

main().catch((err) => {
  console.error("[figma-docs] erro fatal:", err);
  process.exit(1);
});
