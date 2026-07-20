import { createFileRoute } from "@tanstack/react-router";
import { useCallback, useMemo, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import ReactMarkdown from "react-markdown";
import { runAnalysis } from "@/lib/paper-ai.functions";
import { extractPdfText, clip } from "@/lib/pdf-extract";

export const Route = createFileRoute("/")({
  head: () => ({
    meta: [
      { title: "PaperMind — AI Research Paper Assistant" },
      {
        name: "description",
        content:
          "Upload research papers and get instant AI summaries, methodology breakdowns, research gaps, flashcards, quizzes, citations, and Q&A.",
      },
      { property: "og:title", content: "PaperMind — AI Research Paper Assistant" },
      {
        property: "og:description",
        content: "Instant AI analysis of research papers: summaries, gaps, flashcards, and Q&A.",
      },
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

const TABS: { key: TabKey; label: string; icon: string }[] = [
  { key: "summary", label: "Full Analysis", icon: "📄" },
  { key: "concepts", label: "Explain Concepts", icon: "💡" },
  { key: "gaps", label: "Research Gaps", icon: "🔍" },
  { key: "keywords", label: "Keywords", icon: "🏷️" },
  { key: "citation", label: "Citation", icon: "📚" },
  { key: "flashcards", label: "Flashcards", icon: "🎴" },
  { key: "quiz", label: "Quiz", icon: "🧠" },
  { key: "qa", label: "Ask a Question", icon: "💬" },
  { key: "compare", label: "Compare Papers", icon: "⚖️" },
];

function Home() {
  const analyze = useServerFn(runAnalysis);
  const [papers, setPapers] = useState<Paper[]>([]);
  const [activePaperId, setActivePaperId] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>("summary");
  const [output, setOutput] = useState<string>("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [extracting, setExtracting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const activePaper = useMemo(
    () => papers.find((p) => p.id === activePaperId) ?? null,
    [papers, activePaperId],
  );

  const handleFiles = useCallback(async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setError(null);
    setExtracting(true);
    try {
      const newPapers: Paper[] = [];
      for (const file of Array.from(files)) {
        if (file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) continue;
        const text = await extractPdfText(file);
        newPapers.push({
          id: crypto.randomUUID(),
          name: file.name,
          text,
          chars: text.length,
        });
      }
      setPapers((prev) => {
        const merged = [...prev, ...newPapers];
        if (!activePaperId && merged[0]) setActivePaperId(merged[0].id);
        return merged;
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to read PDF");
    } finally {
      setExtracting(false);
    }
  }, [activePaperId]);

  const run = useCallback(
    async (system: string, user: string) => {
      setLoading(true);
      setError(null);
      setOutput("");
      try {
        const res = await analyze({ data: { system, user } });
        setOutput(res.content);
      } catch (e) {
        setError(e instanceof Error ? e.message : "Something went wrong");
      } finally {
        setLoading(false);
      }
    },
    [analyze],
  );

  const runTab = useCallback(
    async (t: TabKey) => {
      setTab(t);
      setOutput("");
      if (t === "qa" || t === "compare") return;
      if (t !== "summary" && !activePaper) return;

      const paperText = activePaper ? clip(activePaper.text) : "";
      const title = activePaper?.name ?? "paper";

      const prompts: Record<Exclude<TabKey, "qa" | "compare">, { system: string; user: string }> = {
        summary: {
          system:
            "You are an expert research assistant. Analyze the given research paper and produce a rigorous structured breakdown in Markdown.",
          user: `Paper: ${title}\n\nProduce these sections with clear Markdown headings:\n\n## TL;DR\n(3-4 sentence summary)\n\n## Abstract Summary\n\n## Methodology\n(Datasets, models, techniques, experimental setup)\n\n## Key Results\n(bullet list, with numbers where possible)\n\n## Research Gap\n(what's missing / limitations)\n\n## Future Work\n(concrete directions)\n\n## Equations / Formulas\n(list any equations you can identify, transcribed in LaTeX if possible; if none, say "No explicit equations detected.")\n\n---\n\nPAPER TEXT:\n${paperText}`,
        },
        concepts: {
          system:
            "You are a patient tutor. Explain difficult concepts from research papers in simple language accessible to a first-year graduate student.",
          user: `Identify the 6-10 most difficult or jargon-heavy concepts in this paper. For each: give the term, a plain-English explanation (2-3 sentences), and a simple analogy or example. Format as Markdown with ### headings per term.\n\nPAPER:\n${paperText}`,
        },
        gaps: {
          system: "You are a critical peer reviewer identifying research gaps and weaknesses.",
          user: `Analyze this paper and produce:\n\n## Explicit Limitations (stated by authors)\n\n## Implicit Gaps (unstated but present)\n\n## Methodological Weaknesses\n\n## Opportunities for Future Research\n\nBe specific and cite what in the paper motivates each point.\n\nPAPER:\n${paperText}`,
        },
        keywords: {
          system: "You extract keywords and index terms from research papers.",
          user: `Extract from this paper:\n\n## Primary Keywords (5-8)\n\n## Technical Terms (10-15)\n\n## Named Methods / Algorithms\n\n## Datasets Mentioned\n\nFormat as Markdown lists.\n\nPAPER:\n${paperText}`,
        },
        citation: {
          system: "You generate accurate academic citations from research paper text.",
          user: `Extract bibliographic info (authors, title, venue, year) from this paper and produce citations in FOUR formats: APA, MLA, IEEE, and BibTeX. Use Markdown code blocks for BibTeX. If a field is missing, indicate [unknown].\n\nPAPER:\n${paperText.slice(0, 8000)}`,
        },
        flashcards: {
          system:
            "You are a study aid generator. Create high-quality flashcards from research paper content.",
          user: `Create 12 flashcards from this paper covering the most important concepts, methods, and findings. Format each as:\n\n**Q:** question\n**A:** answer\n\nSeparate each with a horizontal rule (---).\n\nPAPER:\n${paperText}`,
        },
        quiz: {
          system: "You create rigorous multiple-choice quizzes from research papers.",
          user: `Create a 10-question multiple-choice quiz from this paper. For each question: 4 options (A/B/C/D), then reveal the correct answer and a 1-sentence explanation. Use Markdown.\n\nPAPER:\n${paperText}`,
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
      "You answer questions strictly grounded in the provided research paper. If the paper doesn't contain the answer, say so explicitly. Cite short quotes when useful.",
      `PAPER: ${activePaper.name}\n\nQUESTION: ${question}\n\nPAPER TEXT:\n${clip(activePaper.text)}`,
    );
  }, [activePaper, question, run]);

  const comparePapers = useCallback(async () => {
    if (papers.length < 2) {
      setError("Upload at least 2 papers to compare.");
      return;
    }
    const combined = papers
      .map((p, i) => `=== PAPER ${i + 1}: ${p.name} ===\n${clip(p.text, 20000)}`)
      .join("\n\n");
    await run(
      "You are a research analyst who produces literature surveys and cross-paper comparisons.",
      `Analyze these ${papers.length} research papers and produce a full literature survey:\n\n## 1. Overview\nA short synthesis paragraph.\n\n## 2. Comparison Table\nMarkdown table with columns: Paper | Problem | Method | Dataset | Key Result | Limitation\n\n## 3. Common Algorithms / Techniques\n\n## 4. Accuracy / Performance Comparison\n(numbers where reported)\n\n## 5. Common Themes & Divergences\n\n## 6. Future Research Directions\n\n${combined}`,
    );
  }, [papers, run]);

  return (
    <div className="min-h-screen bg-background">
      {/* Header */}
      <header className="border-b border-border bg-card/50 backdrop-blur-sm sticky top-0 z-10">
        <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div
              className="h-10 w-10 rounded-xl flex items-center justify-center text-primary-foreground font-bold text-xl"
              style={{ background: "var(--gradient-hero)" }}
            >
              P
            </div>
            <div>
              <h1 className="text-lg font-bold tracking-tight">PaperMind</h1>
              <p className="text-xs text-muted-foreground">AI Research Paper Assistant</p>
            </div>
          </div>
          <div className="text-sm text-muted-foreground">
            {papers.length} paper{papers.length === 1 ? "" : "s"} loaded
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-6 py-8">
        {papers.length === 0 ? (
          <HeroUpload
            onPick={() => fileRef.current?.click()}
            onDrop={handleFiles}
            extracting={extracting}
          />
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[280px_1fr] gap-6">
            {/* Sidebar */}
            <aside className="space-y-4">
              <button
                onClick={() => fileRef.current?.click()}
                className="w-full rounded-xl px-4 py-3 text-sm font-medium text-primary-foreground shadow-md hover:opacity-90 transition"
                style={{ background: "var(--gradient-hero)" }}
              >
                + Upload PDFs
              </button>
              <div className="rounded-xl border border-border bg-card p-2 space-y-1">
                {papers.map((p) => (
                  <button
                    key={p.id}
                    onClick={() => setActivePaperId(p.id)}
                    className={`w-full text-left px-3 py-2 rounded-lg text-sm transition ${
                      activePaperId === p.id
                        ? "bg-primary text-primary-foreground"
                        : "hover:bg-muted"
                    }`}
                  >
                    <div className="font-medium truncate">{p.name}</div>
                    <div
                      className={`text-xs ${
                        activePaperId === p.id ? "text-primary-foreground/80" : "text-muted-foreground"
                      }`}
                    >
                      {Math.round(p.chars / 1000)}k chars
                    </div>
                  </button>
                ))}
              </div>
              {papers.length >= 2 && (
                <button
                  onClick={() => {
                    setTab("compare");
                    setOutput("");
                  }}
                  className="w-full rounded-xl border border-accent px-4 py-2 text-sm font-medium text-accent-foreground bg-accent/10 hover:bg-accent/20 transition"
                >
                  ⚖️ Literature Survey Mode
                </button>
              )}
            </aside>

            {/* Main content */}
            <section className="space-y-4">
              <div className="flex flex-wrap gap-2">
                {TABS.map((t) => (
                  <button
                    key={t.key}
                    onClick={() => runTab(t.key)}
                    className={`px-3 py-2 rounded-lg text-sm font-medium transition border ${
                      tab === t.key
                        ? "bg-primary text-primary-foreground border-primary"
                        : "bg-card border-border hover:bg-muted"
                    }`}
                  >
                    <span className="mr-1">{t.icon}</span>
                    {t.label}
                  </button>
                ))}
              </div>

              <div
                className="rounded-2xl border border-border p-6 min-h-[500px]"
                style={{ background: "var(--gradient-card)", boxShadow: "var(--shadow-elegant)" }}
              >
                {error && (
                  <div className="mb-4 rounded-lg border border-destructive/50 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                    {error}
                  </div>
                )}

                {tab === "qa" && (
                  <div className="space-y-4">
                    <h2 className="text-lg font-semibold">Ask about: {activePaper?.name}</h2>
                    <div className="flex gap-2">
                      <input
                        value={question}
                        onChange={(e) => setQuestion(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter") askQuestion();
                        }}
                        placeholder="e.g. What dataset did the authors use?"
                        className="flex-1 rounded-lg border border-input bg-background px-4 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-ring"
                      />
                      <button
                        onClick={askQuestion}
                        disabled={loading || !question.trim()}
                        className="rounded-lg px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                        style={{ background: "var(--gradient-hero)" }}
                      >
                        Ask
                      </button>
                    </div>
                  </div>
                )}

                {tab === "compare" && (
                  <div className="space-y-4">
                    <h2 className="text-lg font-semibold">
                      Cross-Paper Literature Survey ({papers.length} papers)
                    </h2>
                    <p className="text-sm text-muted-foreground">
                      Generate a comparison table, common algorithms, accuracy comparison, and future
                      research directions across all uploaded papers.
                    </p>
                    <button
                      onClick={comparePapers}
                      disabled={loading || papers.length < 2}
                      className="rounded-lg px-4 py-2 text-sm font-medium text-primary-foreground disabled:opacity-50"
                      style={{ background: "var(--gradient-hero)" }}
                    >
                      Generate Literature Survey
                    </button>
                  </div>
                )}

                <div className="mt-6">
                  {loading && (
                    <div className="flex items-center gap-3 text-sm text-muted-foreground">
                      <div className="h-4 w-4 animate-spin rounded-full border-2 border-primary border-t-transparent" />
                      Analyzing with AI...
                    </div>
                  )}
                  {!loading && output && (
                    <article className="prose prose-sm max-w-none prose-headings:font-semibold prose-headings:text-foreground prose-p:text-foreground prose-li:text-foreground prose-strong:text-foreground prose-code:text-accent-foreground prose-code:bg-muted prose-code:px-1 prose-code:rounded">
                      <ReactMarkdown>{output}</ReactMarkdown>
                    </article>
                  )}
                  {!loading && !output && tab !== "qa" && tab !== "compare" && activePaper && (
                    <p className="text-sm text-muted-foreground">
                      Click <span className="font-medium">{TABS.find((t) => t.key === tab)?.label}</span> above to run analysis on{" "}
                      <span className="font-medium">{activePaper.name}</span>.
                    </p>
                  )}
                </div>
              </div>
            </section>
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
      </main>
    </div>
  );
}

function HeroUpload({
  onPick,
  onDrop,
  extracting,
}: {
  onPick: () => void;
  onDrop: (files: FileList | null) => void;
  extracting: boolean;
}) {
  const [drag, setDrag] = useState(false);
  return (
    <div className="text-center py-16">
      <div
        className="inline-block px-4 py-1.5 rounded-full text-xs font-medium mb-6 text-primary-foreground"
        style={{ background: "var(--gradient-hero)" }}
      >
        Powered by Gemini · RAG-ready
      </div>
      <h1 className="text-5xl md:text-6xl font-bold tracking-tight mb-4">
        Read research papers
        <br />
        <span
          className="bg-clip-text text-transparent"
          style={{ backgroundImage: "var(--gradient-hero)" }}
        >
          10× faster
        </span>
      </h1>
      <p className="text-lg text-muted-foreground max-w-2xl mx-auto mb-10">
        Upload a PDF and instantly get summaries, methodology, results, research gaps, flashcards,
        quizzes, citations, and Q&A. Upload multiple papers for a full literature survey.
      </p>

      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDrag(false);
          onDrop(e.dataTransfer.files);
        }}
        className={`max-w-2xl mx-auto rounded-2xl border-2 border-dashed p-12 transition ${
          drag ? "border-primary bg-primary/5" : "border-border bg-card"
        }`}
        style={{ boxShadow: "var(--shadow-glow)" }}
      >
        <div className="text-5xl mb-4">📄</div>
        <p className="font-medium mb-2">
          {extracting ? "Extracting text..." : "Drop your research papers here"}
        </p>
        <p className="text-sm text-muted-foreground mb-6">PDF files up to 20MB · Multiple files supported</p>
        <button
          onClick={onPick}
          disabled={extracting}
          className="rounded-xl px-6 py-3 text-sm font-medium text-primary-foreground shadow-md hover:opacity-90 transition disabled:opacity-50"
          style={{ background: "var(--gradient-hero)" }}
        >
          {extracting ? "Processing..." : "Choose PDFs"}
        </button>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 max-w-4xl mx-auto mt-12">
        {[
          { icon: "📄", label: "Summary" },
          { icon: "🔬", label: "Methodology" },
          { icon: "🔍", label: "Research Gaps" },
          { icon: "🎴", label: "Flashcards" },
          { icon: "🧠", label: "Quiz" },
          { icon: "💬", label: "Q&A" },
          { icon: "📚", label: "Citations" },
          { icon: "⚖️", label: "Compare Papers" },
        ].map((f) => (
          <div key={f.label} className="rounded-xl border border-border bg-card p-4">
            <div className="text-2xl mb-1">{f.icon}</div>
            <div className="text-sm font-medium">{f.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}
