import { pipeline, type FeatureExtractionPipeline } from "@xenova/transformers";
import { config } from "./config.js";

let extractorPromise: Promise<FeatureExtractionPipeline> | null = null;

function getExtractor(): Promise<FeatureExtractionPipeline> {
  if (!extractorPromise) {
    extractorPromise = pipeline(
      "feature-extraction",
      config.embedModel,
    ) as Promise<FeatureExtractionPipeline>;
  }
  return extractorPromise;
}

/**
 * Gera embeddings normalizados (cosine = produto interno).
 * Modelos e5 esperam prefixo "query:" para buscas e "passage:" para documentos.
 */
export async function embed(
  texts: string[],
  kind: "query" | "passage",
): Promise<number[][]> {
  const extractor = await getExtractor();
  const prefix = kind === "query" ? "query: " : "passage: ";
  const out: number[][] = [];
  for (const t of texts) {
    const res = await extractor(prefix + t, {
      pooling: "mean",
      normalize: true,
    });
    out.push(Array.from(res.data as Float32Array));
  }
  return out;
}

export async function embedOne(
  text: string,
  kind: "query" | "passage",
): Promise<number[]> {
  return (await embed([text], kind))[0];
}
