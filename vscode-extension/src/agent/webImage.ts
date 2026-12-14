import * as crypto from "crypto";
import * as fs from "fs";
import * as path from "path";
import * as vscode from "vscode";
import { AuthManager } from "../authManager";
import { getPref } from "../prefs";

/**
 * Built-in web and image tools that work with every chat model:
 * - web_search: Brave Search when a key is saved, otherwise DuckDuckGo's HTML results (no key).
 * - web_fetch: downloads a page and returns its readable text.
 * - generate_image: OpenAI or Gemini image models, using the API key already saved for that provider.
 * Claude uses Anthropic's own server-side web tools instead of the first two when available.
 */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) URDT-PD-VSCode/0.7";

function cfg(): vscode.WorkspaceConfiguration {
  return vscode.workspace.getConfiguration("urdt-pd");
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, outer: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  outer.addEventListener("abort", onAbort);
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
    outer.removeEventListener("abort", onAbort);
  }
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'", "#x27": "'", "#x2F": "/" };

export function decodeEntities(s: string): string {
  return s
    .replace(/&#(\d+);/g, (_m, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&([a-z#0-9]+);/gi, (m, n) => ENTITIES[n] ?? m);
}

export function htmlToText(html: string): string {
  return decodeEntities(
    html
      .replace(/<(script|style|noscript|svg|head)[\s\S]*?<\/\1>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/section|\/article)[^>]*>/gi, "\n")
      .replace(/<li[^>]*>/gi, "\n- ")
      .replace(/<[^>]+>/g, " ")
  )
    .replace(/[ \t\f\v]+/g, " ")
    .replace(/ *\n */g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export interface SearchHit {
  title: string;
  url: string;
  snippet: string;
}

/** Parses DuckDuckGo's HTML results page. */
export function parseDuckDuckGo(html: string): SearchHit[] {
  const hits: SearchHit[] = [];
  const linkRe = /<a[^>]*class="[^"]*result__a[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/g;
  const snipRe = /<(?:a|div)[^>]*class="[^"]*result__snippet[^"]*"[^>]*>([\s\S]*?)<\/(?:a|div)>/g;
  const snippets: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = snipRe.exec(html)) !== null) {
    snippets.push(htmlToText(m[1]));
  }
  let i = 0;
  while ((m = linkRe.exec(html)) !== null) {
    let url = decodeEntities(m[1]);
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) {
      url = decodeURIComponent(uddg[1]);
    } else if (url.startsWith("//")) {
      url = "https:" + url;
    }
    if (/^https?:\/\//.test(url) && !/duckduckgo\.com\/y\.js/.test(url)) {
      hits.push({ title: htmlToText(m[2]), url, snippet: snippets[i] || "" });
    }
    i++;
  }
  return hits;
}

// ---------------------------------------------------------------------------
// Source reliability tiers (used to label search results; the rules are in the system prompt)
// ---------------------------------------------------------------------------

const TIER1_HOST =
  /(^|\.)(iso\.org|iec\.ch|ieee\.org|astm\.org|asme\.org|sae\.org|ipc\.org|din\.de|bsigroup\.com|ansi\.org|ul\.com|nist\.gov|nasa\.gov|osha\.gov|energy\.gov|europa\.eu|ti\.com|analog\.com|st\.com|nxp\.com|microchip\.com|infineon\.com|onsemi\.com|renesas\.com|vishay\.com|murata\.com|tdk\.com|rohm\.com|diodes\.com|bourns\.com|te\.com|molex\.com|bosch-sensortec\.com|espressif\.com|nordicsemi\.com|nvidia\.com|raspberrypi\.com|arduino\.cc|maxongroup\.com|skf\.com|nsk\.com|misumi-ec\.com|mcmaster\.com|digikey\.[a-z.]+|mouser\.[a-z.]+|farnell\.com|docs\.ros\.org|ros\.org|kicad\.org|freecad\.org|python\.org|unitree\.com)$/i;
const TIER2_HOST =
  /(\.edu|\.ac\.[a-z]{2}|\.edu\.[a-z]{2})$|(^|\.)(doi\.org|sciencedirect\.com|springer\.com|link\.springer\.com|wiley\.com|nature\.com|science\.org|tandfonline\.com|sagepub\.com|asmedigitalcollection\.asme\.org|ieeexplore\.ieee\.org|iopscience\.iop\.org|acs\.org|mdpi\.com|frontiersin\.org|plos\.org|ncbi\.nlm\.nih\.gov|openalex\.org|semanticscholar\.org|mit\.edu|ocw\.mit\.edu)$/i;
const TIER4_HOST =
  /(^|\.)(reddit\.com|quora\.com|medium\.com|blogspot\.com|wordpress\.com|youtube\.com|youtu\.be|tiktok\.com|facebook\.com|instagram\.com|pinterest\.[a-z.]+|x\.com|twitter\.com|linkedin\.com|aliexpress\.com|alibaba\.com|amazon\.[a-z.]+|ebay\.[a-z.]+|temu\.com|fiverr\.com|answers\.com|brainly\.[a-z]+|chegg\.com|scribd\.com|coursehero\.com)$/i;

export function sourceTier(url: string): { tier: number; label: string } {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return { tier: 4, label: "Tier 4 · unknown source, do not use" };
  }
  if (/\.gov$|\.mil$/.test(host) || TIER1_HOST.test(host)) {
    return { tier: 1, label: "Tier 1 · standard / official / manufacturer" };
  }
  if (host === "arxiv.org") {
    return { tier: 2, label: "Tier 2 · preprint, not peer-reviewed" };
  }
  if (TIER2_HOST.test(host)) {
    return { tier: 2, label: "Tier 2 · peer-reviewed / academic" };
  }
  if (TIER4_HOST.test(host) || /forum|community|discuss/i.test(host)) {
    return { tier: 4, label: "Tier 4 · forum / social / marketplace, do not use for numbers" };
  }
  return { tier: 3, label: "Tier 3 · general reference, confirm elsewhere" };
}

/** Labels each result with its reliability tier and lists the most reliable first. */
export function rankHits(hits: SearchHit[]): Array<SearchHit & { tier: number; label: string }> {
  return hits
    .map((h, i) => ({ ...h, ...sourceTier(h.url), i }))
    .sort((a, b) => a.tier - b.tier || a.i - b.i)
    .map(({ i: _i, ...rest }) => rest);
}

export async function webSearch(auth: AuthManager, query: string, max: number, signal: AbortSignal): Promise<{ ok: boolean; text: string }> {
  const n = Math.min(10, Math.max(1, max));
  const brave = await auth.getToolKey("brave");
  let hits: SearchHit[] = [];
  let source = "";
  if (brave) {
    const res = await fetchWithTimeout(
      `https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${n}`,
      { headers: { Accept: "application/json", "X-Subscription-Token": brave } },
      20000,
      signal
    );
    if (!res.ok) {
      return { ok: false, text: `Brave Search error ${res.status}: ${(await res.text()).slice(0, 200)}` };
    }
    const j = (await res.json()) as { web?: { results?: Array<{ title?: string; url?: string; description?: string }> } };
    hits = (j.web?.results || []).map((r) => ({ title: htmlToText(r.title || ""), url: r.url || "", snippet: htmlToText(r.description || "") }));
    source = "Brave Search";
  } else {
    const res = await fetchWithTimeout(
      "https://html.duckduckgo.com/html/",
      { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": UA }, body: `q=${encodeURIComponent(query)}` },
      20000,
      signal
    );
    if (!res.ok) {
      return { ok: false, text: `Web search failed (HTTP ${res.status}). Try again later, or add a Brave Search key in the model dialog.` };
    }
    hits = parseDuckDuckGo(await res.text());
    source = "DuckDuckGo";
  }
  hits = hits.slice(0, n);
  if (hits.length === 0) {
    return { ok: false, text: `No results from ${source}. The service may be limiting requests; try a different wording, or add a Brave Search key.` };
  }
  const ranked = rankHits(hits);
  return {
    ok: true,
    text:
      `Results from ${source} for "${query}", most reliable first. Read a page with web_fetch before citing it.\n` +
      ranked.map((h, i) => `${i + 1}. [${h.label}] ${h.title}\n   ${h.url}\n   ${h.snippet}`).join("\n"),
  };
}

export async function webFetch(url: string, maxChars: number, signal: AbortSignal): Promise<{ ok: boolean; text: string }> {
  if (!/^https?:\/\//i.test(url)) {
    return { ok: false, text: "Only http and https URLs can be fetched." };
  }
  const res = await fetchWithTimeout(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5" } }, 25000, signal);
  if (!res.ok) {
    return { ok: false, text: `HTTP ${res.status} from ${url}` };
  }
  const type = res.headers.get("content-type") || "";
  if (/pdf/i.test(type)) {
    return { ok: false, text: `${url} is a PDF. Download it with run_command and extract the text with Python (pypdf).` };
  }
  if (!/text|json|xml|html/i.test(type) && type) {
    return { ok: false, text: `${url} is ${type}, not a text page.` };
  }
  const buf = await res.arrayBuffer();
  const raw = Buffer.from(buf.slice(0, 3_000_000)).toString("utf-8");
  const title = (raw.match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1];
  const text = /html/i.test(type) || /^\s*</.test(raw) ? htmlToText(raw) : raw;
  const cap = Math.min(80_000, Math.max(2000, maxChars));
  return {
    ok: true,
    text: `${title ? "Title: " + htmlToText(title) + "\n" : ""}URL: ${res.url || url}\nSource: ${sourceTier(res.url || url).label}\n\n${text.length > cap ? text.slice(0, cap) + "\n…[truncated]" : text}`,
  };
}

// ---------------------------------------------------------------------------
// Research papers (OpenAlex: peer-reviewed literature; arXiv: preprints). Both free, no key.
// ---------------------------------------------------------------------------

function rebuildAbstract(inv: Record<string, number[]> | null | undefined): string {
  if (!inv) {
    return "";
  }
  const words: string[] = [];
  for (const [w, positions] of Object.entries(inv)) {
    for (const p of positions) {
      words[p] = w;
    }
  }
  return words.filter(Boolean).join(" ");
}

export function parseArxiv(xml: string): Array<{ title: string; url: string; year: string; authors: string; summary: string }> {
  const out: Array<{ title: string; url: string; year: string; authors: string; summary: string }> = [];
  const entries = xml.split(/<entry>/).slice(1);
  for (const e of entries) {
    const tag = (t: string) => decodeEntities(((e.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`)) || [])[1] || "").replace(/\s+/g, " ").trim());
    const authors = [...e.matchAll(/<name>([\s\S]*?)<\/name>/g)].map((m) => m[1].trim());
    out.push({
      title: tag("title"),
      url: tag("id"),
      year: tag("published").slice(0, 4),
      authors: authors.slice(0, 3).join(", ") + (authors.length > 3 ? " et al." : ""),
      summary: tag("summary"),
    });
  }
  return out;
}

export async function searchPapers(query: string, max: number, source: string, signal: AbortSignal): Promise<{ ok: boolean; text: string }> {
  const n = Math.min(10, Math.max(1, max));
  const blocks: string[] = [];
  if (source !== "arxiv") {
    try {
      const url =
        `https://api.openalex.org/works?search=${encodeURIComponent(query)}&per-page=${n}&filter=is_retracted:false` +
        `&select=id,doi,title,publication_year,cited_by_count,authorships,primary_location,open_access,abstract_inverted_index,type`;
      const res = await fetchWithTimeout(url, { headers: { "User-Agent": UA, Accept: "application/json" } }, 25000, signal);
      if (res.ok) {
        const j = (await res.json()) as {
          results?: Array<{
            title?: string;
            doi?: string;
            id?: string;
            publication_year?: number;
            cited_by_count?: number;
            type?: string;
            authorships?: Array<{ author?: { display_name?: string } }>;
            primary_location?: { source?: { display_name?: string } | null; landing_page_url?: string } | null;
            open_access?: { oa_url?: string | null };
            abstract_inverted_index?: Record<string, number[]> | null;
          }>;
        };
        const rows = (j.results || []).map((w, i) => {
          const authors = (w.authorships || []).map((a) => a.author?.display_name || "").filter(Boolean);
          const abs = rebuildAbstract(w.abstract_inverted_index);
          return (
            `${i + 1}. ${w.title || "(untitled)"} (${w.publication_year || "n.d."})\n` +
            `   ${authors.slice(0, 3).join(", ")}${authors.length > 3 ? " et al." : ""} · ${w.primary_location?.source?.display_name || w.type || "unknown venue"} · cited ${w.cited_by_count ?? 0}×\n` +
            `   ${w.doi || w.primary_location?.landing_page_url || w.id}${w.open_access?.oa_url ? `\n   Free full text: ${w.open_access.oa_url}` : ""}\n` +
            (abs ? `   Abstract: ${abs.slice(0, 500)}${abs.length > 500 ? "…" : ""}` : "   (no abstract available)")
          );
        });
        blocks.push(rows.length ? `Peer-reviewed and published literature (OpenAlex, retracted works excluded):\n${rows.join("\n")}` : "OpenAlex: no matches.");
      } else {
        blocks.push(`OpenAlex error ${res.status}.`);
      }
    } catch (err) {
      if (signal.aborted) {
        throw err;
      }
      blocks.push(`OpenAlex unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  if (source !== "openalex") {
    try {
      const res = await fetchWithTimeout(
        `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(query)}&start=0&max_results=${Math.min(n, 5)}&sortBy=relevance`,
        { headers: { "User-Agent": UA } },
        25000,
        signal
      );
      if (res.ok) {
        const items = parseArxiv(await res.text());
        blocks.push(
          items.length
            ? "Preprints (arXiv, NOT peer-reviewed; say so when citing):\n" +
                items.map((p, i) => `${i + 1}. ${p.title} (${p.year})\n   ${p.authors}\n   ${p.url}\n   Abstract: ${p.summary.slice(0, 400)}${p.summary.length > 400 ? "…" : ""}`).join("\n")
            : "arXiv: no matches."
        );
      } else {
        blocks.push(`arXiv error ${res.status}.`);
      }
    } catch (err) {
      if (signal.aborted) {
        throw err;
      }
      blocks.push(`arXiv unavailable: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  const text = blocks.join("\n\n");
  return { ok: /\n1\. /.test(text), text: text + "\n\nRule: cite title, year and DOI/link; prefer highly cited peer-reviewed work; abstracts alone are not enough for design numbers (open the full text)." };
}

// ---------------------------------------------------------------------------
// Image generation
// ---------------------------------------------------------------------------

export const NO_IMAGE_KEY =
  "NO_IMAGE_KEY: no OpenAI or Google Gemini API key is saved, so the image generator cannot run. " +
  "Do not stop here: draw the closest estimated illustration yourself with Python (matplotlib or Pillow; matplotlib 3D for simple solid shapes), " +
  "save it as PNG, show it with show_image, label it \"Estimated illustration\", and end your reply with exactly: " +
  "\"The image generator needs an OpenAI or Google Gemini API key.\"";

const modelCache = new Map<string, string>();

/** Newest OpenAI image model the account can use (model ids change often, so they are looked up). */
async function openAiImageModel(key: string, signal: AbortSignal): Promise<string> {
  const configured = cfg().get<string>("imageModel", "").trim();
  if (configured) {
    return configured;
  }
  if (modelCache.has("openai")) {
    return modelCache.get("openai") as string;
  }
  let pick = "gpt-image-1";
  try {
    const res = await fetchWithTimeout("https://api.openai.com/v1/models", { headers: { Authorization: `Bearer ${key}` } }, 15000, signal);
    if (res.ok) {
      const j = (await res.json()) as { data?: Array<{ id?: string; created?: number }> };
      const imgs = (j.data || []).filter((m) => /^gpt-image/i.test(m.id || "") && !/mini/i.test(m.id || "")).sort((a, b) => (b.created || 0) - (a.created || 0));
      if (imgs[0]?.id) {
        pick = imgs[0].id;
      }
    }
  } catch {
    // keep default
  }
  modelCache.set("openai", pick);
  return pick;
}

/** Newest Gemini model that can return images. */
async function geminiImageModel(key: string, signal: AbortSignal): Promise<string> {
  const configured = cfg().get<string>("imageModel", "").trim();
  if (configured) {
    return configured;
  }
  if (modelCache.has("gemini")) {
    return modelCache.get("gemini") as string;
  }
  const res = await fetchWithTimeout("https://generativelanguage.googleapis.com/v1beta/models?pageSize=300", { headers: { "x-goog-api-key": key } }, 15000, signal);
  if (!res.ok) {
    throw new Error(`Could not list Gemini models (HTTP ${res.status}).`);
  }
  const j = (await res.json()) as { models?: Array<{ name?: string; supportedGenerationMethods?: string[] }> };
  const names = (j.models || [])
    .filter((m) => /image|banana/i.test(m.name || "") && (m.supportedGenerationMethods || []).includes("generateContent") && !/imagen/i.test(m.name || ""))
    .map((m) => (m.name || "").replace(/^models\//, ""));
  if (!names.length) {
    throw new Error("No Gemini image model is available to this API key.");
  }
  // Prefer stable over preview, then the highest version number.
  const version = (n: string) => Number((n.match(/(\d+(?:\.\d+)?)/) || [])[1] || 0);
  names.sort((a, b) => Number(/preview|exp/i.test(a)) - Number(/preview|exp/i.test(b)) || version(b) - version(a));
  modelCache.set("gemini", names[0]);
  return names[0];
}

const SIZES: Record<string, { openai: string; ratio: string }> = {
  square: { openai: "1024x1024", ratio: "1:1" },
  landscape: { openai: "1536x1024", ratio: "3:2" },
  portrait: { openai: "1024x1536", ratio: "2:3" },
};

export interface GeneratedImage {
  path: string;
  mime: string;
  data: string;
  provider: string;
  model: string;
}

export async function generateImage(
  auth: AuthManager,
  prompt: string,
  size: string,
  outDir: string,
  fileName: string,
  signal: AbortSignal
): Promise<GeneratedImage> {
  const setting = getPref<string>("imageProvider", "auto");
  if (setting === "off") {
    throw new Error("Image generation is turned off (setting urdt-pd.imageProvider).");
  }
  const openaiKey = await auth.getApiKey("openai");
  const geminiKey = await auth.getApiKey("gemini");
  const provider = setting === "openai" || setting === "gemini" ? setting : openaiKey ? "openai" : geminiKey ? "gemini" : "";
  if (!provider) {
    throw new Error(NO_IMAGE_KEY);
  }
  const sz = SIZES[size] || SIZES.square;
  let b64 = "";
  let mime = "image/png";
  let model = "";
  if (provider === "openai") {
    if (!openaiKey) {
      throw new Error(NO_IMAGE_KEY);
    }
    model = await openAiImageModel(openaiKey, signal);
    const res = await fetchWithTimeout(
      "https://api.openai.com/v1/images/generations",
      { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${openaiKey}` }, body: JSON.stringify({ model, prompt, size: sz.openai, n: 1 }) },
      300000,
      signal
    );
    const raw = await res.text();
    if (!res.ok) {
      let msg = raw.slice(0, 300);
      try {
        msg = (JSON.parse(raw) as { error?: { message?: string } }).error?.message || msg;
      } catch {
        // raw text
      }
      throw new Error(`OpenAI image error ${res.status}: ${msg}`);
    }
    const j = JSON.parse(raw) as { data?: Array<{ b64_json?: string; url?: string }> };
    b64 = j.data?.[0]?.b64_json || "";
    if (!b64 && j.data?.[0]?.url) {
      const img = await fetchWithTimeout(j.data[0].url, {}, 60000, signal);
      b64 = Buffer.from(await img.arrayBuffer()).toString("base64");
    }
  } else {
    if (!geminiKey) {
      throw new Error(NO_IMAGE_KEY);
    }
    model = await geminiImageModel(geminiKey, signal);
    const res = await fetchWithTimeout(
      `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-goog-api-key": geminiKey },
        body: JSON.stringify({
          contents: [{ role: "user", parts: [{ text: `${prompt}\n\nAspect ratio ${sz.ratio}.` }] }],
          generationConfig: { responseModalities: ["TEXT", "IMAGE"] },
        }),
      },
      300000,
      signal
    );
    const raw = await res.text();
    if (!res.ok) {
      throw new Error(`Gemini image error ${res.status}: ${raw.slice(0, 300)}`);
    }
    const j = JSON.parse(raw) as { candidates?: Array<{ content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> } }> };
    const part = (j.candidates?.[0]?.content?.parts || []).find((p) => p.inlineData?.data);
    b64 = part?.inlineData?.data || "";
    mime = part?.inlineData?.mimeType || "image/png";
  }
  if (!b64) {
    throw new Error(`The ${provider} image model returned no image (it may have declined the prompt).`);
  }
  fs.mkdirSync(outDir, { recursive: true });
  const ext = mime === "image/jpeg" ? ".jpg" : mime === "image/webp" ? ".webp" : ".png";
  const slug = (fileName || prompt).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "image";
  const file = path.join(outDir, `${slug}-${crypto.randomBytes(3).toString("hex")}${ext}`);
  fs.writeFileSync(file, Buffer.from(b64, "base64"));
  return { path: file, mime, data: b64, provider, model };
}
