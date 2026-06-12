import { config } from "./config.js";

const BASE = "https://api.figma.com/v1";

export interface Chunk {
  id: string; // `${fileKey}:${nodeId}`
  fileKey: string;
  fileName: string;
  pageName: string;
  frameName: string;
  nodeId: string;
  text: string;
  link: string;
}

// --- Figma node tree (only the bits we use) ---
interface Node {
  id: string;
  name: string;
  type: string;
  characters?: string;
  children?: Node[];
}

interface FigmaError extends Error {
  status?: number;
  detail?: string;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const MAX_RETRIES = 8; // tentativas extras em 429/5xx antes de desistir
//                        (com teto de 60s, da ~8min pro rate limit da Figma resetar)
const MAX_BACKOFF_MS = 60_000; // teto de espera por tentativa (a Figma as vezes
//                                manda Retry-After absurdo, tipo dias; ignoramos)
const REQUEST_TIMEOUT_MS = 30_000; // aborta requisicao travada e cai no retry

/**
 * Quanto esperar antes da proxima tentativa. Respeita o header Retry-After
 * (em segundos) quando a Figma manda, mas com teto: um Retry-After gigante
 * (visto em campo: ~4 dias) nao pode travar a indexacao. Sem header, backoff
 * exponencial.
 */
function backoffMs(attempt: number, retryAfter: string | null): number {
  const fromHeader = retryAfter != null ? Number(retryAfter) * 1000 : NaN;
  const base =
    Number.isFinite(fromHeader) && fromHeader > 0
      ? fromHeader
      : 1000 * 2 ** attempt; // 1s, 2s, 4s, ...
  return Math.min(base, MAX_BACKOFF_MS);
}

async function figmaGet<T>(path: string): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    let res: Response;
    try {
      res = await fetch(`${BASE}${path}`, {
        headers: { "X-Figma-Token": config.figmaToken },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
    } catch (e) {
      // timeout/erro de rede: trata como transitorio e tenta de novo
      if (attempt < MAX_RETRIES) {
        const wait = backoffMs(attempt, null);
        console.error(
          `  Figma rede/timeout em ${path} - aguardando ${Math.round(wait / 1000)}s (tentativa ${attempt + 1}/${MAX_RETRIES})`,
        );
        await sleep(wait);
        continue;
      }
      throw e;
    }
    if (res.ok) return (await res.json()) as T;

    // 429 (rate limit) e 5xx sao transitorios: espera e tenta de novo.
    const transient = res.status === 429 || res.status >= 500;
    if (transient && attempt < MAX_RETRIES) {
      const wait = backoffMs(attempt, res.headers.get("retry-after"));
      console.error(
        `  Figma ${res.status} em ${path} - aguardando ${Math.round(wait / 1000)}s (tentativa ${attempt + 1}/${MAX_RETRIES})`,
      );
      await sleep(wait);
      continue;
    }

    let detail = res.statusText;
    try {
      const body = (await res.json()) as { err?: string };
      if (body?.err) detail = body.err;
    } catch {
      // corpo nao-JSON: mantem o statusText
    }
    const err: FigmaError = new Error(`Figma API ${res.status} ${detail} em ${path}`);
    err.status = res.status;
    err.detail = detail;
    throw err;
  }
}

interface NodesResponse {
  nodes: Record<string, { document: Node } | null>;
}

/**
 * Puxa as subarvores completas de um conjunto de nodes via /nodes.
 * Se a Figma responder 400 "too large", divide o lote ao meio e tenta de novo,
 * ate caber. Assim funciona em arquivos grandes sem puxar tudo de uma vez.
 */
async function fetchNodes(
  fileKey: string,
  ids: string[],
  depth?: number,
): Promise<Record<string, Node>> {
  if (ids.length === 0) return {};
  const depthParam = depth != null ? `&depth=${depth}` : "";
  const idsParam = ids.map(encodeURIComponent).join(",");
  try {
    const data = await figmaGet<NodesResponse>(
      `/files/${fileKey}/nodes?ids=${idsParam}${depthParam}`,
    );
    const out: Record<string, Node> = {};
    for (const [id, val] of Object.entries(data.nodes)) {
      if (val?.document) out[id] = val.document;
    }
    return out;
  } catch (e) {
    const { status, detail } = e as FigmaError;
    const tooLarge = status === 400 && /too large/i.test(detail ?? "");
    if (tooLarge && ids.length > 1) {
      const mid = Math.ceil(ids.length / 2);
      const [a, b] = await Promise.all([
        fetchNodes(fileKey, ids.slice(0, mid), depth),
        fetchNodes(fileKey, ids.slice(mid), depth),
      ]);
      return { ...a, ...b };
    }
    if (tooLarge) {
      // um unico node ainda grande demais: pula em vez de derrubar tudo
      console.error(`  aviso: node ${ids[0]} grande demais, ignorado`);
      return {};
    }
    throw e;
  }
}

async function listProjectFileKeys(projectId: string): Promise<string[]> {
  const data = await figmaGet<{ files: { key: string }[] }>(
    `/projects/${projectId}/files`,
  );
  return data.files.map((f) => f.key);
}

/** Resolve a lista final de file keys a partir de keys explicitas + projetos. */
export async function resolveFileKeys(): Promise<string[]> {
  const keys = new Set(config.fileKeys);
  for (const pid of config.projectIds) {
    for (const k of await listProjectFileKeys(pid)) keys.add(k);
  }
  return [...keys];
}

function deepLink(fileKey: string, fileName: string, nodeId: string): string {
  // Em URLs o node-id usa "-" no lugar de ":".
  const node = encodeURIComponent(nodeId.replace(":", "-"));
  return `https://www.figma.com/design/${fileKey}/${encodeURIComponent(fileName)}?node-id=${node}`;
}

/** Junta recursivamente todo o texto sob um node. */
function gatherText(node: Node): string[] {
  const parts: string[] = [];
  if (node.type === "TEXT" && node.characters) parts.push(node.characters);
  if (node.children) for (const c of node.children) parts.push(...gatherText(c));
  return parts;
}

/**
 * Quebra um arquivo em chunks por frame de primeiro nivel dentro de cada pagina.
 * Cada chunk = todo o texto daquele frame, com link direto pro node.
 */
const NODE_BATCH = 50; // ids por requisicao /nodes (a divisao por "too large" cuida do resto)

export async function fetchFileChunks(fileKey: string): Promise<Chunk[]> {
  // 1. Esqueleto leve: so as paginas (CANVAS), sem conteudo profundo.
  //    depth=1 garante resposta pequena mesmo em arquivos enormes.
  const skeleton = await figmaGet<{ name: string; document: Node }>(
    `/files/${fileKey}?depth=1`,
  );
  const fileName = skeleton.name;
  const pages = skeleton.document.children ?? [];
  if (pages.length === 0) return [];

  // 2. Frames de primeiro nivel de cada pagina (depth=1: nomes/ids, ainda sem texto).
  const pageNodes = await fetchNodes(fileKey, pages.map((p) => p.id), 1);
  const frameToPage = new Map<string, string>();
  const frameIds: string[] = [];
  for (const page of pages) {
    for (const frame of pageNodes[page.id]?.children ?? []) {
      frameToPage.set(frame.id, page.name);
      frameIds.push(frame.id);
    }
  }
  if (frameIds.length === 0) return [];

  // 3. Subarvore completa de cada frame (agora sim com o texto), em lotes.
  //    Pequena pausa entre lotes pra nao estourar o rate limit da Figma
  //    (o retry em figmaGet cobre o resto se ainda assim vier 429).
  const frameNodes: Record<string, Node> = {};
  for (let i = 0; i < frameIds.length; i += NODE_BATCH) {
    if (i > 0) await sleep(400);
    Object.assign(
      frameNodes,
      await fetchNodes(fileKey, frameIds.slice(i, i + NODE_BATCH)),
    );
  }

  const chunks: Chunk[] = [];
  for (const id of frameIds) {
    const node = frameNodes[id];
    if (!node) continue;
    const text = gatherText(node).join("\n").trim();
    if (text.length < 2) continue; // pula frames puramente visuais
    chunks.push({
      id: `${fileKey}:${node.id}`,
      fileKey,
      fileName,
      pageName: frameToPage.get(id) ?? "",
      frameName: node.name,
      nodeId: node.id,
      text,
      link: deepLink(fileKey, fileName, node.id),
    });
  }
  return chunks;
}
