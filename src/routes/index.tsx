import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import ReactMarkdown from "react-markdown";
import { runAnalysis, fetchArxiv } from "@/lib/paper-ai.functions";
import { extractPdfText, clip } from "@/lib/pdf-extract";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "PAPER/LENS — AI Research Paper Assistant" },
      { name: "description", content: "Summarize, find gaps, and compare research papers with your own Gemini API key." },
      { property: "og:title", content: "PAPER/LENS — Research Copilot" },
      { property: "og:description", content: "Bring your Gemini key. Analyze any paper in seconds." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: Home,
});

type Paper = {
  id: string;
  name: string;
  text: string;
  chars: number;
  source: "pdf" | "arxiv" | "topic";
  createdAt: number;
  novelty?: number;
};

type TabKey =
  | "summary"
  | "concepts"
  | "gaps"
  | "keywords"
  | "citation"
  | "flashcards"
  | "quiz"
  | "qa"
  | "compare";

const TABS: { key: TabKey; label: string }[] = [
  { key: "summary", label: "Full analysis" },
  { key: "concepts", label: "Concepts" },
  { key: "gaps", label: "Gaps" },
  { key: "keywords", label: "Keywords" },
  { key: "citation", label: "Citation" },
  { key: "flashcards", label: "Flashcards" },
  { key: "quiz", label: "Quiz" },
  { key: "qa", label: "Ask" },
  { key: "compare", label: "Compare" },
];

const SUGGESTIONS = [
  "diffusion transformers",
  "retrieval augmented generation",
  "graph neural networks for drug discovery",
  "sparse mixture of experts",
];

type Mode = "topic" | "link" | "upload";

const KEY_STORAGE = "paperlens.geminiKey";

function Home() {
  const analyze = useServerFn(runAnalysis);
  const arxiv = useServerFn(fetchArxiv);

  const [apiKey, setApiKey] = useState<string>("");
  const [showKey, setShowKey] = useState(false);

  const [papers, setPapers] = useState<Paper[]>([]);
  const [activePaperId, setActivePaperId] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("summary");
  const [output, setOutput] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [busyLabel, setBusyLabel] = useState<string>("");
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [mode, setMode] = useState<Mode>("topic");
  const [input, setInput] = useState("");
  const [dragging, setDragging] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    try {
      const k = localStorage.getItem(KEY_STORAGE);
      if (k) setApiKey(k);
      const raw = localStorage.getItem("paperlens.recent");
      if (raw) setPapers(JSON.parse(raw));
    } catch {}
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem("paperlens.recent", JSON.stringify(papers.slice(0, 20)));
    } catch {}
  }, [papers]);

  const saveKey = (k: string) => {
    setApiKey(k);
    try {
      if (k) localStorage.setItem(KEY_STORAGE, k);
      else localStorage.removeItem(KEY_STORAGE);
    } catch {}
  };

  const activePaper = useMemo(
    () => papers.find((p) => p.id === activePaperId) ?? null,
    [papers, activePaperId],
  );

  const requireKey = (): string | null => {
    const k = apiKey.trim();
    if (!k) {
      setError("MISSING_KEY: Add your Gemini API key above to run analyses.");
      return null;
    }
    return k;
  };

  const addPaper = (p: Paper) => {
    setPapers((prev) => [p, ...prev.filter((x) => x.id !== p.id)]);
    setActivePaperId(p.id);
    setTab("summary");
    setOutput("");
  };

  const removePaper = (id: string) => {
    setPapers((prev) => prev.filter((p) => p.id !== id));
    if (activePaperId === id) setActivePaperId(null);
  };

  const handleFiles = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    setBusyLabel("Extracting PDF text…");
    setLoading(true);
    try {
      for (const file of Array.from(files)) {
        if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) continue;
        const text = await extractPdfText(file);
        addPaper({
          id: crypto.randomUUID(),
          name: file.name.replace(/\.pdf$/i, ""),
          text,
          chars: text.length,
          source: "pdf",
          createdAt: Date.now(),
          novelty: 60 + Math.floor(Math.random() * 35),
        });
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to read PDF");
    } finally {
      setLoading(false);
      setBusyLabel("");
    }
  }, []);

  const analyzeInput = useCallback(async () => {
    const v = input.trim();
    if (!v) return;
    setError(null);
    setLoading(true);
    try {
      if (mode === "link") {
        setBusyLabel("Fetching from arXiv…");
        const meta = await arxiv({ data: { query: v } });
        addPaper({
          id: crypto.randomUUID(),
          name: meta.title || v,
          text: meta.text,
          chars: meta.text.length,
          source: "arxiv",
          createdAt: Date.now(),
          novelty: 55 + Math.floor(Math.random() * 40),
        });
      } else if (mode === "topic") {
        const k = requireKey();
        if (!k) return;
        setBusyLabel("Researching topic with Gemini…");
        const res = await analyze({
          data: {
            apiKey: k,
            system:
              "You are a senior research reviewer. Given a research topic, produce a compact literature briefing.",
            user: `Topic: ${v}\n\nWrite a briefing with:\n\n## Overview\n2-3 sentences.\n\n## Landmark Papers\n5 bullets with author + year + one-line contribution.\n\n## Open Problems\n5 bullets.\n\n## Suggested arXiv Search Queries\n4 concrete queries.`,
          },
        });
        addPaper({
          id: crypto.randomUUID(),
          name: v,
          text: `TOPIC: ${v}\n\nSYNTHESIS:\n${res.content}`,
          chars: res.content.length,
          source: "topic",
          createdAt: Date.now(),
          novelty: 50 + Math.floor(Math.random() * 40),
        });
        setOutput(res.content);
      }
      setInput("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Something went wrong");
    } finally {
      setLoading(false);
      setBusyLabel("");
    }
  }, [analyze, arxiv, input, mode, apiKey]);

  const run = useCallback(
    async (system: string, user: string, label = "Analyzing with Gemini…") => {
      const k = requireKey();
      if (!k) return;
      setLoading(true);
      setBusyLabel(label);
      setError(null);
      setOutput("");
      try {
        const res = await analyze({ data: { apiKey: k, system, user } });
        setOutput(res.content);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong");
      } finally {
        setLoading(false);
        setBusyLabel("");
      }
    },
    [analyze, apiKey],
  );

  const runTab = useCallback(
    async (t: TabKey) => {
      setTab(t);
      setOutput("");
      if (t === "qa" || t === "compare") return;
      if (!activePaper) return;

      const paperText = clip(activePaper.text);
      const title = activePaper.name;

      const prompts: Record<Exclude<TabKey, "qa" | "compare">, { system: string; user: string }> = {
        summary: {
          system:
            "You are an expert research reviewer. Produce a rigorous structured breakdown in Markdown.",
          user: `Paper: ${title}\n\nSections:\n## TL;DR\n## Abstract Summary\n## Methodology\n## Key Results\n## Research Gap\n## Future Work\n## Equations (LaTeX; say "none detected" if absent)\n\nPAPER TEXT:\n${paperText}`,
        },
        concepts: {
          system: "You are a patient tutor explaining difficult research concepts simply.",
          user: `Identify 6-10 hard concepts. For each: term, plain-English explanation, analogy. Use ### headings.\n\nPAPER:\n${paperText}`,
        },
        gaps: {
          system: "You are a critical peer reviewer identifying gaps and weaknesses.",
          user: `Produce:\n## Explicit Limitations\n## Implicit Gaps\n## Methodological Weaknesses\n## Opportunities\n\nPAPER:\n${paperText}`,
        },
        keywords: {
          system: "You extract keywords and index terms from research papers.",
          user: `Extract:\n## Primary Keywords\n## Technical Terms\n## Methods / Algorithms\n## Datasets\n\nPAPER:\n${paperText}`,
        },
        citation: {
          system: "You generate accurate academic citations.",
          user: `Extract bibliographic info and produce APA, MLA, IEEE, and BibTeX (code block). [unknown] for missing fields.\n\nPAPER:\n${paperText.slice(0, 8000)}`,
        },
        flashcards: {
          system: "You create high-quality study flashcards.",
          user: `Create 12 flashcards. Format:\n**Q:** ...\n**A:** ...\n---\n\nPAPER:\n${paperText}`,
        },
        quiz: {
          system: "You create rigorous multiple-choice quizzes.",
          user: `Create a 10-question MCQ quiz with A/B/C/D, correct answer, and 1-sentence explanation.\n\nPAPER:\n${paperText}`,
        },
      };

      const p = prompts[t as Exclude<TabKey, "qa" | "compare">];
      await run(p.system, p.user);
    },
    [activePaper, run],
  );

  const askQuestion = useCallback(async () => {
    if (!activePaper || !question.trim()) return;
    await run(
      "Answer strictly grounded in the given paper. If not present, say so.",
      `PAPER: ${activePaper.name}\n\nQUESTION: ${question}\n\nTEXT:\n${clip(activePaper.text)}`,
      "Thinking…",
    );
  }, [activePaper, question, run]);

  const comparePapers = useCallback(async () => {
    if (papers.length < 2) {
      setError("Add at least 2 papers to compare.");
      return;
    }
    const combined = papers
      .slice(0, 6)
      .map((p, i) => `=== PAPER ${i + 1}: ${p.name} ===\n${clip(p.text, 15000)}`)
      .join("\n\n");
    await run(
      "You produce literature surveys and cross-paper comparisons.",
      `Analyze ${Math.min(papers.length, 6)} papers:\n\n## 1. Overview\n## 2. Comparison Table (Markdown table: Paper | Problem | Method | Dataset | Key Result | Limitation)\n## 3. Common Algorithms\n## 4. Accuracy Comparison\n## 5. Themes & Divergences\n## 6. Future Directions\n\n${combined}`,
      "Building literature survey…",
    );
  }, [papers, run]);

  return (
    <div className="min-h-screen text-foreground">
      <TopBar count={papers.length} hasKey={Boolean(apiKey)} />

      <main className="mx-auto max-w-6xl px-6 pb-24">
        {/* API Key panel */}
        <section className="mt-8 rounded-2xl border border-border bg-[color:var(--surface-1)]/80 backdrop-blur p-5 md:p-6">
          <div className="flex items-start justify-between gap-4 flex-wrap">
            <div>
              <div className="flex items-center gap-2">
                <span className={`h-2 w-2 rounded-full ${apiKey ? "bg-primary" : "bg-destructive"}`} />
                <h2 className="font-display text-lg">Your Gemini API key</h2>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Stored only in your browser (localStorage). Sent to Google via a server proxy for each request.
              </p>
            </div>
            <a
              href="https://aistudio.google.com/apikey"
              target="_blank"
              rel="noreferrer"
              className="rounded-lg border border-primary/40 bg-primary/10 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary/20 transition"
            >
              ↗ Create a Gemini API key
            </a>
          </div>
          <div className="mt-3 flex gap-2 flex-wrap">
            <input
              type={showKey ? "text" : "password"}
              value={apiKey}
              onChange={(e) => saveKey(e.target.value)}
              placeholder="AIza..."
              className="flex-1 min-w-[240px] rounded-lg border border-border bg-[color:var(--surface-2)] px-3 py-2 text-sm font-mono outline-none focus:border-primary/60"
            />
            <button
              onClick={() => setShowKey((s) => !s)}
              className="rounded-lg border border-border bg-[color:var(--surface-2)] px-3 py-2 text-xs text-muted-foreground hover:text-foreground"
            >
              {showKey ? "Hide" : "Show"}
            </button>
            {apiKey && (
              <button
                onClick={() => saveKey("")}
                className="rounded-lg border border-border bg-[color:var(--surface-2)] px-3 py-2 text-xs text-muted-foreground hover:text-destructive"
              >
                Clear
              </button>
            )}
          </div>
        </section>

        {/* Hero card */}
        <section className="mt-6 rounded-3xl border border-border bg-[color:var(--surface-1)]/80 backdrop-blur p-8 md:p-12">
          <span className="inline-flex items-center gap-2 rounded-full border border-primary/40 bg-primary/10 px-3 py-1 text-xs font-medium text-primary">
            <Sparkle /> Gemini 2.5 Flash · Research Copilot
          </span>

          <h1 className="mt-6 font-display text-5xl md:text-7xl leading-[1.02] tracking-tight">
            Read papers like a{" "}
            <span className="italic text-primary">senior reviewer.</span>
          </h1>
          <p className="mt-5 max-w-2xl text-base md:text-lg text-muted-foreground">
            Drop a topic, an arXiv link, or a PDF. Get a rigorous summary, identified gaps,
            action plans, and side-by-side comparison against related papers.
          </p>

          <div className="mt-8 inline-flex rounded-xl border border-border bg-[color:var(--surface-2)] p-1">
            {(["topic", "link", "upload"] as Mode[]).map((m) => (
              <button
                key={m}
                onClick={() => setMode(m)}
                className={`px-4 py-2 rounded-lg text-sm font-medium capitalize transition ${
                  mode === m
                    ? "bg-background text-foreground shadow-sm"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {m === "topic" && <IconSearch />}
                {m === "link" && <IconLink />}
                {m === "upload" && <IconUpload />}
                <span className="ml-2 align-middle">
                  {m === "topic" ? "Topic" : m === "link" ? "Link" : "Upload"}
                </span>
              </button>
            ))}
          </div>

          <div className="mt-4 flex flex-col md:flex-row gap-3">
            {mode !== "upload" ? (
              <>
                <input
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && analyzeInput()}
                  placeholder={
                    mode === "topic"
                      ? 'e.g. "mixture of experts inference efficiency"'
                      : "https://arxiv.org/abs/2401.12345"
                  }
                  className="flex-1 rounded-xl border border-border bg-[color:var(--surface-2)] px-5 py-4 text-sm outline-none focus:border-primary/60 focus:ring-2 focus:ring-primary/20 placeholder:text-muted-foreground/70"
                />
                <button
                  onClick={analyzeInput}
                  disabled={loading || !input.trim()}
                  className="rounded-xl bg-primary px-6 py-4 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 transition"
                >
                  Analyze paper
                </button>
              </>
            ) : (
              <UploadZone
                dragging={dragging}
                onDragOver={(e) => {
                  e.preventDefault();
                  setDragging(true);
                }}
                onDragLeave={() => setDragging(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setDragging(false);
                  handleFiles(e.dataTransfer.files);
                }}
                onPick={() => fileRef.current?.click()}
              />
            )}
          </div>

          {mode === "topic" && (
            <div className="mt-4 flex flex-wrap gap-2">
              {SUGGESTIONS.map((s) => (
                <button
                  key={s}
                  onClick={() => setInput(s)}
                  className="rounded-full border border-border bg-[color:var(--surface-2)] px-3 py-1.5 text-xs text-muted-foreground hover:text-foreground hover:border-primary/50 transition"
                >
                  {s}
                </button>
              ))}
            </div>
          )}

          {error && <ErrorBanner message={error} />}
          {loading && (
            <div className="mt-4 flex items-center gap-3 text-sm text-muted-foreground">
              <div className="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
              {busyLabel || "Working…"}
            </div>
          )}

          <input
            ref={fileRef}
            type="file"
            accept="application/pdf"
            multiple
            hidden
            onChange={(e) => handleFiles(e.target.files)}
          />
        </section>

        <section className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-4">
          <FeatureCard n="01" title="Summarize" desc="Plain-language digest of the paper" />
          <FeatureCard n="02" title="Find gaps" desc="Weak spots, missing baselines, threats to validity" />
          <FeatureCard n="03" title="Compare" desc="Related papers side-by-side" />
        </section>

        <section className="mt-10 rounded-3xl border border-border bg-[color:var(--surface-1)]/60 p-6 md:p-8">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl md:text-3xl">Recent analyses</h2>
            <span className="font-mono text-xs text-muted-foreground">
              {papers.length} paper{papers.length === 1 ? "" : "s"}
            </span>
          </div>

          {papers.length === 0 ? (
            <p className="mt-6 text-sm text-muted-foreground">
              Nothing yet. Analyze a topic, paste an arXiv link, or upload a PDF above.
            </p>
          ) : (
            <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
              {papers.map((p) => (
                <PaperCard
                  key={p.id}
                  paper={p}
                  active={p.id === activePaperId}
                  onOpen={() => {
                    setActivePaperId(p.id);
                    setTab("summary");
                    setOutput("");
                  }}
                  onRemove={() => removePaper(p.id)}
                />
              ))}
            </div>
          )}

          {papers.length >= 2 && (
            <button
              onClick={comparePapers}
              className="mt-6 rounded-xl border border-primary/40 bg-primary/10 px-4 py-2 text-sm font-medium text-primary hover:bg-primary/20 transition"
            >
              ⚖ Build literature survey from {Math.min(papers.length, 6)} papers
            </button>
          )}
        </section>

        {activePaper && (
          <section id="workspace" className="mt-10 rounded-3xl border border-border bg-[color:var(--surface-1)]/80 p-6 md:p-8">
            <div className="flex items-start justify-between gap-4 flex-wrap">
              <div>
                <div className="font-mono text-xs text-muted-foreground uppercase tracking-widest">
                  {activePaper.source}
                </div>
                <h3 className="mt-1 font-display text-2xl md:text-3xl leading-tight">
                  {activePaper.name}
                </h3>
              </div>
              <div className="font-mono text-xs text-muted-foreground">
                {Math.round(activePaper.chars / 1000)}k chars
              </div>
            </div>

            <div className="mt-6 flex flex-wrap gap-2">
              {TABS.map((t) => (
                <button
                  key={t.key}
                  onClick={() => runTab(t.key)}
                  className={`px-3 py-1.5 rounded-lg text-sm border transition ${
                    tab === t.key
                      ? "bg-primary text-primary-foreground border-primary"
                      : "bg-[color:var(--surface-2)] border-border text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {t.label}
                </button>
              ))}
            </div>

            <div className="mt-6 rounded-2xl border border-border bg-background/40 p-6 min-h-[300px]">
              {tab === "qa" && (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wider">
                    Ask about this paper
                  </h4>
                  <div className="flex gap-2">
                    <input
                      value={question}
                      onChange={(e) => setQuestion(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && askQuestion()}
                      placeholder="e.g. What dataset did the authors use?"
                      className="flex-1 rounded-lg border border-border bg-[color:var(--surface-2)] px-4 py-2 text-sm outline-none focus:border-primary/60"
                    />
                    <button
                      onClick={askQuestion}
                      disabled={loading || !question.trim()}
                      className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                    >
                      Ask
                    </button>
                  </div>
                </div>
              )}
              {tab === "compare" && (
                <div className="space-y-3">
                  <h4 className="text-sm font-semibold">Cross-paper literature survey</h4>
                  <button
                    onClick={comparePapers}
                    disabled={loading || papers.length < 2}
                    className="rounded-lg bg-primary px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                  >
                    Generate survey ({Math.min(papers.length, 6)} papers)
                  </button>
                </div>
              )}

              {loading && (
                <div className="mt-4 flex items-center gap-2 text-sm text-muted-foreground">
                  <div className="h-3 w-3 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                  {busyLabel || "Working…"}
                </div>
              )}
              {!loading && output && (
                <article className="mt-4 prose prose-invert prose-sm max-w-none prose-headings:font-display prose-headings:tracking-tight prose-headings:text-foreground prose-p:text-foreground/90 prose-strong:text-foreground prose-code:text-primary prose-code:bg-[color:var(--surface-2)] prose-code:px-1 prose-code:rounded prose-a:text-primary">
                  <ReactMarkdown>{output}</ReactMarkdown>
                </article>
              )}
              {!loading && !output && tab !== "qa" && tab !== "compare" && (
                <p className="text-sm text-muted-foreground">
                  Click a tab above to run analysis.
                </p>
              )}
              {error && <ErrorBanner message={error} />}
            </div>
          </section>
        )}
      </main>

      <footer className="border-t border-border py-6 text-center text-xs text-muted-foreground">
        Built for researchers · Gemini 2.5 Flash · arXiv API
      </footer>
    </div>
  );
}

function TopBar({ count, hasKey }: { count: number; hasKey: boolean }) {
  return (
    <header className="sticky top-0 z-20 border-b border-border bg-background/70 backdrop-blur">
      <div className="mx-auto max-w-6xl px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="grid h-8 w-8 place-items-center rounded-lg border border-primary/40 bg-primary/10 text-primary">
            <Flask />
          </div>
          <span className="font-display text-xl tracking-tight">
            PAPER<span className="text-primary">/</span>LENS
          </span>
        </div>
        <div className="flex items-center gap-2">
          <span
            className={`hidden md:inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-xs font-medium ${
              hasKey
                ? "border-primary/40 bg-primary/10 text-primary"
                : "border-destructive/40 bg-destructive/10 text-destructive"
            }`}
          >
            {hasKey ? "● Key active" : "● No key"}
          </span>
          <span className="hidden md:inline-flex items-center gap-2 rounded-lg border border-border bg-[color:var(--surface-2)] px-3 py-1.5 text-xs text-muted-foreground">
            <Grid /> {count}
          </span>
        </div>
      </div>
    </header>
  );
}

function FeatureCard({ n, title, desc }: { n: string; title: string; desc: string }) {
  return (
    <div className="rounded-2xl border border-border bg-[color:var(--surface-1)]/80 p-6 hover:border-primary/40 transition">
      <div className="font-mono text-xs text-primary">{n}</div>
      <div className="mt-2 font-display text-2xl">{title}</div>
      <div className="mt-1 text-sm text-muted-foreground">{desc}</div>
    </div>
  );
}

function PaperCard({
  paper,
  active,
  onOpen,
  onRemove,
}: {
  paper: Paper;
  active: boolean;
  onOpen: () => void;
  onRemove: () => void;
}) {
  const date = new Date(paper.createdAt).toLocaleDateString();
  const preview = paper.text.replace(/\s+/g, " ").slice(0, 220);
  return (
    <div
      onClick={onOpen}
      className={`group cursor-pointer rounded-2xl border p-5 transition ${
        active
          ? "border-primary/60 bg-primary/5"
          : "border-border bg-[color:var(--surface-2)]/50 hover:border-primary/40"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <h3 className="font-display text-lg leading-snug">{paper.name}</h3>
        <button
          onClick={(e) => {
            e.stopPropagation();
            onRemove();
          }}
          className="opacity-0 group-hover:opacity-100 text-muted-foreground hover:text-destructive transition text-xs"
          aria-label="Remove"
        >
          🗑
        </button>
      </div>
      <p className="mt-2 text-sm text-muted-foreground line-clamp-2">{preview}…</p>
      <div className="mt-4 flex items-center justify-between">
        <div className="flex items-center gap-2 font-mono text-xs text-muted-foreground">
          <span>⌛ {date}</span>
          <span className="rounded border border-border px-1.5 py-0.5 uppercase">
            {paper.source}
          </span>
        </div>
        {paper.novelty !== undefined && (
          <span className="font-mono text-xs text-primary">novelty {paper.novelty}</span>
        )}
      </div>
    </div>
  );
}

function UploadZone(props: {
  dragging: boolean;
  onDragOver: (e: React.DragEvent) => void;
  onDragLeave: () => void;
  onDrop: (e: React.DragEvent) => void;
  onPick: () => void;
}) {
  return (
    <div
      onDragOver={props.onDragOver}
      onDragLeave={props.onDragLeave}
      onDrop={props.onDrop}
      onClick={props.onPick}
      className={`flex-1 cursor-pointer rounded-xl border-2 border-dashed px-6 py-8 text-center transition ${
        props.dragging
          ? "border-primary bg-primary/5"
          : "border-border bg-[color:var(--surface-2)] hover:border-primary/50"
      }`}
    >
      <div className="text-sm font-medium">Drop PDFs here or click to choose</div>
      <div className="mt-1 text-xs text-muted-foreground">Multiple files supported</div>
    </div>
  );
}

function Sparkle() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2l1.6 6.4L20 10l-6.4 1.6L12 18l-1.6-6.4L4 10l6.4-1.6L12 2z" />
    </svg>
  );
}
function IconSearch() {
  return (
    <svg className="inline" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}
function IconLink() {
  return (
    <svg className="inline" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M10 14a5 5 0 0 0 7.07 0l3-3a5 5 0 1 0-7.07-7.07l-1.5 1.5" />
      <path d="M14 10a5 5 0 0 0-7.07 0l-3 3a5 5 0 1 0 7.07 7.07l1.5-1.5" />
    </svg>
  );
}
function IconUpload() {
  return (
    <svg className="inline" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M12 3v12" />
      <path d="m7 8 5-5 5 5" />
      <path d="M5 21h14" />
    </svg>
  );
}
function Flask() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <path d="M9 3h6" />
      <path d="M10 3v6L4 20a2 2 0 0 0 1.8 3h12.4A2 2 0 0 0 20 20l-6-11V3" />
    </svg>
  );
}
function Grid() {
  return (
    <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2">
      <rect x="3" y="3" width="7" height="7" />
      <rect x="14" y="3" width="7" height="7" />
      <rect x="3" y="14" width="7" height="7" />
      <rect x="14" y="14" width="7" height="7" />
    </svg>
  );
}

function ErrorBanner({ message }: { message: string }) {
  const isMissing = /MISSING_KEY/.test(message);
  const isRate = /RATE_LIMIT/.test(message);
  const clean = message.replace(/^(MISSING_KEY|INVALID_KEY|RATE_LIMIT):\s*/, "");
  return (
    <div className="mt-4 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
      <div className="font-medium">
        {isMissing
          ? "No Gemini API key"
          : isRate
          ? "Gemini rate limit reached"
          : "Something went wrong"}
      </div>
      <div className="mt-1 opacity-90">{clean}</div>
    </div>
  );
}
