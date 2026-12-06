import axios from "axios";
import fs from "fs";
import path from "path";
import { randomUUID } from "crypto";
import { Request, Response } from "express";

const OLLAMA_URL = process.env.OLLAMA_URL ?? "http://127.0.0.1:11434/api/chat";
const MODEL = process.env.OLLAMA_MODEL ?? "qwen2.5:3b";
const DATA_DIR = process.env.DATA_DIR ?? path.join(process.cwd(), "data");
// Files in DATA_DIR: pcr.json, index-rank.json, combined-oi-price-rank.json, index-map.json (optional)

// ---------- 1. Data layer ----------
type Row = {
  symbol: string; changePct?: number; avgOI?: number; combinedRank?: number; signal?: string;
  oiPcr?: number; volPcr?: number; expiry?: string; indices?: string[];
};
type IndexRow = { name: string; value?: number; change?: number; changePct: number };

const toNum = (v: any): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const norm = (s: string) => s.toUpperCase().replace(/[^A-Z0-9]/g, "");

function readRaw(file: string): any {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), "utf8"));
}
function asArray(raw: any): any[] {
  if (Array.isArray(raw)) return raw;
  if (raw && typeof raw === "object") return (Object.values(raw).find(Array.isArray) as any[]) ?? [];
  return [];
}

// index-map.json (optional): { "NIFTY BANK": ["AXISBANK","HDFCBANK",...], ... }  or  [{ index, symbols: [...] }]
function loadIndexMap(): Map<string, string[]> | null {
  try {
    const raw = readRaw("index-map.json");
    const m = new Map<string, string[]>();
    const add = (idx: string, s: any) => {
      const sym = String(typeof s === "object" ? s?.symbol : s).toUpperCase();
      if (sym) m.set(sym, [...(m.get(sym) ?? []), idx]);
    };
    if (Array.isArray(raw)) for (const e of raw) for (const s of e.symbols ?? e.stocks ?? []) add(String(e.index ?? e.name), s);
    else for (const [idx, list] of Object.entries(raw)) if (Array.isArray(list)) for (const s of list) add(idx, s);
    return m;
  } catch {
    return null;
  }
}

let cache: { at: number; stocks: Row[]; indices: IndexRow[]; hasMap: boolean; indexNames: string[] } | null = null;

function loadData() {
  if (cache && Date.now() - cache.at < 60_000) return cache; // reload every 60s
  const map = new Map<string, Row>();

  // pcr.json: { symbol, expiry, type, CE, PE, oiPCR, volumePCR }
  for (const p of asArray(readRaw("pcr.json"))) {
    const symbol = String(p.symbol ?? "").toUpperCase();
    if (!symbol || map.has(symbol)) continue;
    map.set(symbol, {
      symbol, expiry: p.expiry, oiPcr: toNum(p.oiPCR ?? p.pcr), volPcr: toNum(p.volumePCR),
      signal: p.type ? String(p.type).toUpperCase() : undefined, // used only when the rank file has no signal
    });
  }

  // combined-oi-price-rank.json: { buy: [ {symbol,pChange,avgInOI,priceRank,oiRank,combinedRank} ], sell: [ ... ] }
  const ranked = readRaw("combined-oi-price-rank.json");
  const lists: [string, any[]][] = Array.isArray(ranked) ? [["", ranked]] : Object.entries(ranked).filter(([, v]) => Array.isArray(v)) as [string, any[]][];
  for (const [key, list] of lists) {
    for (const s of list) {
      const symbol = String(s.symbol ?? "").toUpperCase();
      if (!symbol) continue;
      const changePct = toNum(s.pChange);
      const r = map.get(symbol) ?? { symbol };
      r.changePct = changePct;
      r.avgOI = toNum(s.avgInOI);
      r.combinedRank = toNum(s.combinedRank);
      const k = key.toUpperCase();
      r.signal = k === "BUY" || k === "SELL" ? k : changePct === undefined ? r.signal : changePct >= 0 ? "BUY" : "SELL";
      map.set(symbol, r);
    }
  }

  const idxMap = loadIndexMap();
  if (idxMap) for (const r of map.values()) r.indices = idxMap.get(r.symbol);

  // index-rank.json: { indexRank: [ { index, indexSymbol, percentChange, variation, last } ] }
  const indices: IndexRow[] = asArray(readRaw("index-rank.json")).map((i) => ({
    name: String(i.index ?? i.indexSymbol), value: toNum(i.last), change: toNum(i.variation), changePct: Number(i.percentChange),
  }));

  const mapNames = new Set<string>();
  idxMap?.forEach((list) => list.forEach((n) => mapNames.add(n)));
  const indexNames = [...new Set([...indices.map((i) => i.name), ...mapNames])];

  cache = { at: Date.now(), stocks: [...map.values()], indices, hasMap: !!idxMap, indexNames };
  return cache;
}

// ---------- 2. Understand the question (rules, not the 3B model) ----------
type Spec = {
  minChange?: number; maxChange?: number; minPcr?: number; maxPcr?: number;
  metric?: "oi" | "vol"; signal?: string; pcrIntent?: boolean; stocksIn?: boolean;
  symbol?: string; index?: boolean; indexName?: string; sort?: "gainers" | "losers";
};
const N = "(\\d+(?:\\.\\d+)?)";

function findIndexName(text: string, names: string[]): string | undefined {
  const t = norm(text.replace(/bank\s*nifty/gi, "nifty bank"));
  let best: string | undefined;
  for (const n of names) {
    const k = norm(n);
    if (k.length >= 5 && t.includes(k) && (!best || k.length > norm(best).length)) best = n;
  }
  return best;
}

function parseSpec(text: string, symbols: Set<string>, indexNames: string[]): Spec | null {
  const t = text.toLowerCase();
  const spec: Spec = {};
  let m: RegExpMatchArray | null;

  // price-change filters: "up 3%", "> 3%", "3% >", "3% or more", "below 2%", "down 3%", or a bare "3%" (= at least 3%)
  const GT = "(?:>=?|≥|\\b(?:greater than|more than|above|over|up|gain\\w*|rise\\w*|risen|at least|minimum)\\b)";
  const LT = "(?:<=?|≤|\\b(?:less than|below|under|at most|maximum)\\b)";
  const DOWN = "\\b(?:down|fall\\w*|fell|lost|loss\\w*|drop\\w*|decline\\w*)\\b";
  const BTW = t.match(/between\s*(-?\d+(?:\.\d+)?)\s*%?\s*(?:and|to|-)\s*(-?\d+(?:\.\d+)?)\s*%/);
  if (BTW) {
    spec.minChange = Math.min(Number(BTW[1]), Number(BTW[2]));
    spec.maxChange = Math.max(Number(BTW[1]), Number(BTW[2]));
  } else if ((m = t.match(new RegExp(`${DOWN}\\s*(?:by\\s*)?${N}\\s*%`)))) spec.maxChange = -Number(m[1]);
  else if ((m = t.match(new RegExp(`${GT}\\s*${N}\\s*%`)) ?? t.match(new RegExp(`${N}\\s*%\\s*(?:>=?|≥|\\+|or more|and above|or above|and more|plus|greater)`)))) spec.minChange = Number(m[1]);
  else if ((m = t.match(new RegExp(`${LT}\\s*${N}\\s*%`)) ?? t.match(new RegExp(`${N}\\s*%\\s*(?:<=?|≤|or less|and below|or below)`)))) spec.maxChange = Number(m[1]);
  else if ((m = t.match(new RegExp(`${N}\\s*%`)))) spec.minChange = Number(m[1]);
  if (spec.maxChange === undefined && /\b(negative|red|falling)\b/.test(t)) spec.maxChange = -0.01;
  if (spec.minChange === undefined && /\b(positive|green|rising)\b/.test(t)) spec.minChange = 0.01;
  // PCR thresholds: "pcr above 0.6", "oi pcr < 0.5", "below 0.5 OI PCR", "volume pcr over 1"
  const PGT = "(?:>=?|≥|\\b(?:above|over|greater than|more than|at least)\\b)";
  const PLT = "(?:<=?|≤|\\b(?:below|under|less than|at most)\\b)";
  const PCR = "(?:(?:oi|volume|vol)\\s*)?pcr";
  const grab = (...res: string[]) => { for (const r of res) { const x = t.match(new RegExp(r)); if (x) return Number(x[1]); } return undefined; };
  const minP = grab(`${PCR}\\s*(?:is\\s*)?${PGT}\\s*${N}`, `${PGT}\\s*${N}(?!\\s*%)\\s*${PCR}`);
  const maxP = grab(`${PCR}\\s*(?:is\\s*)?${PLT}\\s*${N}`, `${PLT}\\s*${N}(?!\\s*%)\\s*${PCR}`);
  if (minP !== undefined) spec.minPcr = minP;
  if (maxP !== undefined) spec.maxPcr = maxP;

  if (/\b(volume|vol)\s*pcr\b|\bpcr\s*(volume|vol)\b/.test(t)) spec.metric = "vol";
  if (/\bbuy\b/.test(t)) spec.signal = "BUY";
  if (/\bsell\b/.test(t)) spec.signal = "SELL";
  if (/\b(pcr|oi|open interest)\b/.test(t)) spec.pcrIntent = true;
  if (/\b(stocks?|shares?|companies|constituents?|members?)\b/.test(t)) spec.stocksIn = true;

  if (/\b(top )?gainers?\b/.test(t)) spec.sort = "gainers";
  if (/\b(top )?losers?\b/.test(t)) spec.sort = "losers";
  if (/\b(nifty|sensex|bank ?nifty|index|indices|sector)\b/.test(t)) spec.index = true;
  spec.indexName = findIndexName(text, indexNames);
  if (!spec.indexName) delete spec.indexName;

  for (const w of text.toUpperCase().match(/[A-Z&-]{2,15}/g) ?? [])
    if (symbols.has(w)) { spec.symbol = w; break; }

  if (/^\s*(what|define|explain)\b/.test(t) && Object.keys(spec).every((k) => ["pcrIntent", "index"].includes(k))) return null;
  return Object.keys(spec).length ? spec : null;
}

const wantsStocks = (s: Spec) =>
  !!(s.stocksIn || s.symbol || s.pcrIntent || s.signal || s.sort || [s.minChange, s.maxChange, s.minPcr, s.maxPcr].some((v) => v !== undefined));

function runSpec(spec: Spec, stocks: Row[], indices: IndexRow[]) {
  if ((spec.index || spec.indexName) && !wantsStocks(spec)) {
    const rows = spec.indexName ? indices.filter((i) => norm(i.name) === norm(spec.indexName!)) : indices;
    return { kind: "index" as const, rows: rows.length ? rows : indices };
  }
  const pv = (r: Row) => (spec.metric === "vol" ? r.volPcr : r.oiPcr);
  let rows = stocks;
  if (spec.symbol) rows = rows.filter((s) => s.symbol === spec.symbol);
  if (spec.indexName) rows = rows.filter((s) => s.indices?.some((i) => norm(i) === norm(spec.indexName!)));
  if (spec.minChange !== undefined) rows = rows.filter((s) => s.changePct !== undefined && s.changePct >= spec.minChange!);
  if (spec.maxChange !== undefined) rows = rows.filter((s) => s.changePct !== undefined && s.changePct <= spec.maxChange!);
  if (spec.minPcr !== undefined) rows = rows.filter((s) => pv(s) !== undefined && pv(s)! > spec.minPcr!);
  if (spec.maxPcr !== undefined) rows = rows.filter((s) => pv(s) !== undefined && pv(s)! < spec.maxPcr!);
  if (spec.signal) rows = rows.filter((s) => s.signal === spec.signal);
  if (spec.pcrIntent) rows = rows.filter((s) => s.oiPcr !== undefined || s.volPcr !== undefined);

  const chg = (r: Row, d: number) => r.changePct ?? d;
  rows = [...rows];
  if (spec.sort === "losers") rows.sort((a, b) => chg(a, 1e9) - chg(b, 1e9));
  else if (spec.sort === "gainers") rows.sort((a, b) => chg(b, -1e9) - chg(a, -1e9));
  else if (spec.pcrIntent) rows.sort(spec.maxPcr !== undefined && spec.minPcr === undefined ? (a, b) => (pv(a) ?? 1e9) - (pv(b) ?? 1e9) : (a, b) => (pv(b) ?? -1) - (pv(a) ?? -1));
  else if (spec.signal) rows.sort((a, b) => (a.combinedRank ?? 1e9) - (b.combinedRank ?? 1e9));
  else rows.sort((a, b) => chg(b, -1e9) - chg(a, -1e9));
  return { kind: "stocks" as const, rows };
}

// ---------- 3. Sessions (in memory) ----------
type Msg = { role: "system" | "user" | "assistant"; content: string };
type Session = { history: Msg[]; lastSpec?: Spec; touched: number };
const sessions = new Map<string, Session>();
setInterval(() => {
  for (const [id, s] of sessions) if (Date.now() - s.touched > 2 * 3600_000) sessions.delete(id);
}, 600_000).unref();

// ---------- 4. LLM ----------
const SYSTEM = `You are Trading Copilot, an assistant for Indian stock market users (NSE/BSE).
Rules: use ONLY the DATA block when one is given and never invent prices, percentages, PCR values or index membership.
Fields: changePct = price change %, oiPcr = open-interest put-call ratio, volPcr = volume put-call ratio,
signal = BUY (price change positive) or SELL (negative), combinedRank = price+OI rank (lower is stronger), indices = indexes the stock belongs to.
If DATA is empty, say nothing matched. Keep answers under 5 short sentences. Do not give buy/sell advice; describe the data only.`;

async function askLLM(messages: Msg[]): Promise<string> {
  const r = await axios.post(
    OLLAMA_URL,
    { model: MODEL, messages, stream: false, keep_alive: "30m", options: { temperature: 0.2, num_predict: 220, num_ctx: 4096 } },
    { timeout: 120_000 }
  );
  return r.data?.message?.content ?? "";
}

// ---------- 5. Express handler ----------
export async function copilotHandler(req: Request, res: Response) {
  try {
    const message: string = String(req.body?.message ?? "").trim().slice(0, 500);
    if (!message) return res.status(400).json({ error: "message is required" });

    const sessionId: string = req.body?.sessionId && sessions.has(req.body.sessionId) ? req.body.sessionId : randomUUID();
    const session = sessions.get(sessionId) ?? { history: [], touched: Date.now() };
    sessions.set(sessionId, session);
    session.touched = Date.now();

    const { stocks, indices, hasMap, indexNames } = loadData();
    let spec = parseSpec(message, new Set(stocks.map((s) => s.symbol)), indexNames);
    if (spec && session.lastSpec && /\b(those|them|same|also|now|only|among)\b/i.test(message))
      spec = { ...session.lastSpec, ...spec };

    // Index membership needs the mapping file; never let the model guess it
    if (spec && !hasMap && ((spec.indexName && wantsStocks(spec)) || (spec.symbol && spec.index))) {
      return res.json({
        sessionId, rows: [], spec,
        reply: "I don't have the stock-to-index mapping yet. Add index-map.json to the data folder (index name to list of stock symbols) and I can answer index membership questions.",
      });
    }

    let userContent = message;
    let rows: unknown[] = [];
    if (spec) {
      session.lastSpec = spec;
      const result = runSpec(spec, stocks, indices);
      rows = result.rows.slice(0, 25).map((r: any) => (result.kind === "stocks" ? { ...r, pcr: r.oiPcr } : r)); // "pcr" alias keeps older chat scripts working
      const compact = result.rows.slice(0, 10).map((r: any) =>
        result.kind === "index" ? r
          : { symbol: r.symbol, changePct: r.changePct, oiPcr: r.oiPcr, volPcr: r.volPcr, signal: r.signal, combinedRank: r.combinedRank, indices: r.indices }
      );
      userContent = `${message}\n\nDATA (${result.kind}, ${result.rows.length} matches, showing ${compact.length}):\n${JSON.stringify(compact)}`;
    }

    const reply = await askLLM([{ role: "system", content: SYSTEM }, ...session.history.slice(-10), { role: "user", content: userContent }]);
    session.history.push({ role: "user", content: message }, { role: "assistant", content: reply });
    if (session.history.length > 20) session.history.splice(0, session.history.length - 20);

    return res.json({ sessionId, reply, rows, spec });
  } catch (e: any) {
    console.error("copilot error:", e?.code, e?.message);
    return res.status(502).json({ error: "The AI service is not reachable right now. Try again in a moment." });
  }
}