import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const MODEL = "gemini-2.5-flash";

const InputSchema = z.object({
  system: z.string().min(1),
  user: z.string().min(1),
  json: z.boolean().optional(),
});

async function callGemini(system: string, user: string, json = false): Promise<string> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("Missing GEMINI_API_KEY");

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${MODEL}:generateContent?key=${key}`;

  const body: Record<string, unknown> = {
    systemInstruction: { parts: [{ text: system }] },
    contents: [{ role: "user", parts: [{ text: user }] }],
  };
  if (json) {
    body.generationConfig = { responseMimeType: "application/json" };
  }

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });

  if (!res.ok) {
    const errText = await res.text();
    if (res.status === 429) throw new Error("Gemini rate limit reached. Please try again shortly.");
    throw new Error(`Gemini request failed [${res.status}]: ${errText}`);
  }

  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const parts = data.candidates?.[0]?.content?.parts ?? [];
  return parts.map((p) => p.text ?? "").join("");
}

export const runAnalysis = createServerFn({ method: "POST" })
  .inputValidator((d: unknown) => InputSchema.parse(d))
  .handler(async ({ data }) => {
    const content = await callGemini(data.system, data.user, data.json);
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
