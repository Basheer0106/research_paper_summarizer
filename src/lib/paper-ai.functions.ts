import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

const MODEL = "gemini-2.5-flash";

const InputSchema = z.object({
  system: z.string().min(1),
  user: z.string().min(1),
  json: z.boolean().optional(),
});

export const PAPER_AI_ERROR_CODES = {
  MISSING_KEY: "MISSING_KEY",
  RATE_LIMIT: "RATE_LIMIT",
  INVALID_KEY: "INVALID_KEY",
} as const;

async function callGemini(apiKey: string, system: string, user: string, json = false): Promise<string> {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${apiKey}`;

  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
  };
  if (json) body.generationConfig = { responseMimeType: "application/json" };

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 429 || /quota|rate/i.test(errText)) {
      throw new Error(`${PAPER_AI_ERROR_CODES.RATE_LIMIT}: Your Gemini API key has hit its rate limit or quota.`);
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      throw new Error(`${PAPER_AI_ERROR_CODES.INVALID_KEY}: Your Gemini API key was rejected by Google.`);
    }
    throw new Error(`Gemini request failed [${res.status}]: ${errText.slice(0, 300)}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? "").join("");
}

async function getUserKey(supabase: any, userId: string): Promise<string> {
  const { data, error } = await supabase
    .from("profiles")
    .select("gemini_api_key")
    .eq("id", userId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  const key = data?.gemini_api_key?.trim();
  if (!key) {
    throw new Error(
      `${PAPER_AI_ERROR_CODES.MISSING_KEY}: Add your Gemini API key in your profile to run analyses.`,
    );
  }
  return key;
}

export const runAnalysis = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((d: unknown) => InputSchema.parse(d))
  .handler(async ({ data, context }) => {
    const key = await getUserKey(context.supabase, context.userId);
    const content = await callGemini(key, data.system, data.user, data.json);
    return { content };
  });

// Fetch arXiv metadata + abstract from a URL / id
const ArxivInput = z.object({ query: z.string().min(3) });

function extractArxivId(input: string): string | null {
  const s = input.trim();
  const m1 = s.match(/arxiv\.org\/(?:abs|pdf)\/([0-9]{4}\.[0-9]{4,5})(v\d+)?/i);
  if (m1) return m1[1];
  const m2 = s.match(/^([0-9]{4}\.[0-9]{4,5})(v\d+)?$/);
  if (m2) return m2[1];
  return null;
}

export const fetchArxiv = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => ArxivInput.parse(d))
  .handler(async ({ data }) => {
    const id = extractArxivId(data.query);
    const apiUrl = id
      ? `https://export.arxiv.org/api/query?id_list=${id}`
      : `https://export.arxiv.org/api/query?search_query=${encodeURIComponent(
          "all:" + data.query,
        )}&start=0&max_results=1`;

    const res = await fetch(apiUrl);
    if (!res.ok) throw new Error(`arXiv request failed [${res.status}]`);
    const xml = await res.text();

    const entry = xml.split("<entry>")[1]?.split("</entry>")[0] ?? "";
    if (!entry) throw new Error("No paper found on arXiv for that query.");

    const pick = (tag: string) =>
      entry.match(new RegExp(`<${tag}[^>]*>([\\s\\S]*?)</${tag}>`))?.[1]?.trim() ?? "";
    const title = pick("title").replace(/\s+/g, " ");
    const summary = pick("summary").replace(/\s+/g, " ");
    const published = pick("published");
    const authors = Array.from(entry.matchAll(/<name>([\s\S]*?)<\/name>/g))
      .map((m) => m[1].trim())
      .join(", ");
    const linkMatch = entry.match(/<id>([\s\S]*?)<\/id>/);
    const url = linkMatch?.[1]?.trim() ?? "";

    const text = `TITLE: ${title}\nAUTHORS: ${authors}\nPUBLISHED: ${published}\nURL: ${url}\n\nABSTRACT:\n${summary}`;
    return { title, authors, published, url, text };
  });
