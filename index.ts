import axios, { AxiosInstance } from "axios";
import { wrapper } from "axios-cookiejar-support";
import { CookieJar } from "tough-cookie";

import cron from "node-cron";
import * as fs from "fs";
import * as path from "path";

import { generateStockPerformance } from "./generate-stock-performance";
import { generateIndexPerformance } from "./generate-index-performance";
import { stockPCRScanner } from "./stock-pcr-ratio";
import { NseScraper } from "./nse";

interface OIRecord {
  symbol: string;
  avgInOI: number;
}

interface PriceRecord {
  symbol: string;
  pChange: number;
}

interface MomentumSnapshot {
  timestamp: string;
  pChange: number;
  avgInOI: number;
}

interface MomentumDetails {
  direction: "BUY" | "SELL";
  score: number;
  alignmentScore: number;
  consistencyScore: number;
  smoothnessScore: number;
  latestConfirmationScore: number;
  trendConsistency: number;
  spikeRisk: "LOW" | "MEDIUM" | "HIGH";
  status: "WARMING_UP" | "STRONG" | "GOOD" | "MODERATE" | "WEAK";
  sampleCount: number;
}

interface MomentumHistory {
  [symbol: string]: MomentumSnapshot[];
}

interface RankedStock {
  symbol: string;
  pChange: number;
  avgInOI: number;
  priceRank: number;
  oiRank: number;
  combinedRank: number;
  momentum: MomentumDetails;
}

interface RankedIndex {
  index: string;
  indexSymbol: string;
  percentChange: number;
  variation: number;
  last: number;
}

interface ScannerResult {
  generatedAt: string;
  buy: RankedStock[];
  sell: RankedStock[];
  summary: {
    oiRecords: number;
    priceRecords: number;
    matchedRecords: number;
    buyCount: number;
    sellCount: number;
  };
}

interface ScannerIndexResult {
  generatedAt: string;
  indexRank: RankedIndex[];
}

const OI_URL =
  "https://www.nseindia.in/api/live-analysis-oi-spurts-underlyings";

const PRICE_URL =
  "https://www.nseindia.in/api/NextApi/apiClient/marketWatchApi?functionName=getIndicesData&symbol=SECURITIES%20IN%20F%26O";

const INDEX_URL = "https://www.nseindia.in/api/allIndices";

const OUTPUT_DIR = path.join(process.cwd(), "output");
const OUTPUT_FILE = path.join(OUTPUT_DIR, "combined-oi-price-rank.json");

const INDEX_OUTPUT_FILE = path.join(OUTPUT_DIR, "index-rank.json");
const INDEX_OUTPUT_FILE_DATA_FOLDER =
  "/var/www/html/tradingcopilot/assets/data/index-rank.json";

const HISTORY_FILE = path.join(OUTPUT_DIR, "combined-oi-price-history.json");

const HISTORY_LIMIT = 10;
const MIN_MOMENTUM_SNAPSHOTS = 3;

const TOP_COUNT = 30;

// Change to false if you don't want an immediate scan on startup.
let RUN_ON_START = true;

const value: boolean = process.argv[2] === "true";

console.log("Value:", value);

// Your application logic
if (value) {
  RUN_ON_START = true;
  console.log("Running RUN_ON_START in TRUE mode");
} else {
  RUN_ON_START = false;
  console.log("Running RUN_ON_START in DEFAULT mode");
}

function log(message: string): void {
  console.log(
    `[${new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
    })}] ${message}`
  );
}

// Find arrays containing objects in nested NSE responses.
function findRecordArray(data: any, requiredFields: string[]): any[] {
  if (Array.isArray(data)) {
    const matching = data.filter(
      (item) =>
        item &&
        typeof item === "object" &&
        !Array.isArray(item) &&
        requiredFields.some((field) =>
          Object.keys(item).some(
            (key) => key.toLowerCase() === field.toLowerCase()
          )
        )
    );

    if (matching.length > 0) {
      return matching;
    }

    for (const item of data) {
      const result = findRecordArray(item, requiredFields);
      if (result.length > 0) return result;
    }
  }

  if (data && typeof data === "object") {
    for (const value of Object.values(data)) {
      const result = findRecordArray(value, requiredFields);
      if (result.length > 0) return result;
    }
  }

  return [];
}

// Read a field without depending on its letter case.
function getField(record: any, aliases: string[]): any {
  if (!record || typeof record !== "object") return undefined;

  for (const alias of aliases) {
    const key = Object.keys(record).find(
      (k) => k.toLowerCase() === alias.toLowerCase()
    );

    if (key !== undefined && record[key] !== null) {
      return record[key];
    }
  }

  return undefined;
}

function toNumber(value: any): number {
  if (typeof value === "number") {
    return Number.isFinite(value) ? value : NaN;
  }

  if (value === null || value === undefined) {
    return NaN;
  }

  const cleaned = String(value).replace(/,/g, "").replace(/%/g, "").trim();

  const parsed = Number(cleaned);

  return Number.isFinite(parsed) ? parsed : NaN;
}

function normalizeSymbol(value: any): string {
  return String(value ?? "")
    .trim()
    .toUpperCase()
    .replace(/\s+/g, "");
}

// Extract OI data
function extractOIRecords(response: any): OIRecord[] {
  const rows = findRecordArray(response, ["symbol", "avgInOI"]);

  const result: OIRecord[] = [];

  for (const row of rows) {
    const symbol = normalizeSymbol(getField(row, ["symbol", "underlying"]));

    const avgInOI = toNumber(
      getField(row, ["avgInOI", "avgOi", "averageOI", "averageInOI"])
    );

    if (!symbol || !Number.isFinite(avgInOI)) continue;

    result.push({
      symbol,
      avgInOI,
    });
  }

  return result;
}

// Extract price change data
function extractPriceRecords(response: any): PriceRecord[] {
  const rows = findRecordArray(response, ["symbol", "pChange"]);

  const result: PriceRecord[] = [];

  for (const row of rows) {
    const symbol = normalizeSymbol(getField(row, ["symbol", "underlying"]));

    const pChange = toNumber(
      getField(row, ["pChange", "changePercentage", "percentChange"])
    );

    if (!symbol || !Number.isFinite(pChange)) continue;

    result.push({
      symbol,
      pChange,
    });
  }

  return result;
}

// Rank calculation for matched records.
function calculateRankings(
  oiRecords: OIRecord[],
  priceRecords: PriceRecord[]
): {
  buy: RankedStock[];
  sell: RankedStock[];
  matchedRecords: number;
} {
  // 1. Create OI lookup.
  const oiMap = new Map<string, number>();

  for (const item of oiRecords) {
    oiMap.set(item.symbol, item.avgInOI);
  }

  // 2. Match symbols.
  const matched: Array<{
    symbol: string;
    avgInOI: number;
    pChange: number;
  }> = [];

  const usedSymbols = new Set<string>();

  for (const price of priceRecords) {
    if (!oiMap.has(price.symbol) || usedSymbols.has(price.symbol)) {
      continue;
    }

    usedSymbols.add(price.symbol);

    matched.push({
      symbol: price.symbol,
      pChange: price.pChange,
      avgInOI: oiMap.get(price.symbol)!,
    });
  }

  // 3. Save historical snapshots for ALL matched stocks.
  const timestamp = new Date().toLocaleString("sv-SE", {
    timeZone: "Asia/Kolkata"
  }).replace(" ", "T") + "+05:30";

  const history = updateMomentumHistory(matched, timestamp);

  // 4. Calculate OI ranking.
  const oiSorted = [...matched].sort((a, b) => b.avgInOI - a.avgInOI);

  const oiRankMap = new Map<string, number>();

  oiSorted.forEach((item, index) => {
    oiRankMap.set(item.symbol, index + 1);
  });

  // 5. Create ranked BUY / SELL lists.

  function createRankedList(
    candidates: typeof matched,
    direction: "BUY" | "SELL"
  ): RankedStock[] {
    const priceSorted = [...candidates].sort((a, b) =>
      direction === "BUY" ? b.pChange - a.pChange : a.pChange - b.pChange
    );

    return priceSorted
      .map((item, index) => {
        const priceRank = index + 1;
        const oiRank = oiRankMap.get(item.symbol)!;

        const momentum = calculateMomentumScore(
          history[item.symbol] || [],
          direction
        );

        return {
          symbol: item.symbol,
          pChange: item.pChange,
          avgInOI: item.avgInOI,
          priceRank,
          oiRank,
          combinedRank: priceRank + oiRank,
          momentum,
        };
      })
      .sort((a, b) =>
        direction === "BUY"
          ? b.pChange - a.pChange ||
          b.momentum.score - a.momentum.score ||
          a.oiRank - b.oiRank
          : a.pChange - b.pChange ||
          b.momentum.score - a.momentum.score ||
          a.oiRank - b.oiRank
      )
      .slice(0, TOP_COUNT);
  }

  // 6. BUY candidates.
  const buyCandidates = matched.filter((item) => item.pChange > 0);

  // 7. SELL candidates.
  const sellCandidates = matched.filter((item) => item.pChange < 0);

  const buy = createRankedList(buyCandidates, "BUY");

  const sell = createRankedList(sellCandidates, "SELL");

  return {
    buy,
    sell,
    matchedRecords: matched.length,
  };
}

function calculateIndexRankings(indexRecords: RankedIndex[]): RankedIndex[] {
  const sortedIndexes: RankedIndex[] = indexRecords
    .sort((a, b) => Math.abs(b.percentChange) - Math.abs(a.percentChange))
    .map((item) => ({
      index: item.index,
      indexSymbol: item.indexSymbol,
      percentChange: item.percentChange,
      variation: item.variation,
      last: item.last,
    }));

  return sortedIndexes;
}

//Update Momentum History
function updateMomentumHistory(
  matched: Array<{
    symbol: string;
    pChange: number;
    avgInOI: number;
  }>,
  timestamp: string
): MomentumHistory {
  if (!fs.existsSync(OUTPUT_DIR)) {
    fs.mkdirSync(OUTPUT_DIR, { recursive: true });
  }

  let history: MomentumHistory = {};

  if (fs.existsSync(HISTORY_FILE)) {
    try {
      history = JSON.parse(fs.readFileSync(HISTORY_FILE, "utf8"));
    } catch (error) {
      console.error("Unable to read momentum history:", error);
    }
  }

  for (const stock of matched) {
    if (!history[stock.symbol]) {
      history[stock.symbol] = [];
    }

    const snapshots = history[stock.symbol];

    // Avoid duplicate snapshots for the same timestamp.
    if (
      snapshots.length > 0 &&
      snapshots[snapshots.length - 1].timestamp === timestamp
    ) {
      snapshots[snapshots.length - 1] = {
        timestamp,
        pChange: stock.pChange,
        avgInOI: stock.avgInOI,
      };
    } else {
      snapshots.push({
        timestamp,
        pChange: stock.pChange,
        avgInOI: stock.avgInOI,
      });
    }

    // Retain only the latest 10 snapshots.
    history[stock.symbol] = snapshots.slice(-HISTORY_LIMIT);
  }

  // Persist history.
  const tempFile = HISTORY_FILE + ".tmp";

  fs.writeFileSync(tempFile, JSON.stringify(history, null, 2));

  fs.renameSync(tempFile, HISTORY_FILE);

  return history;
}

function calculateMomentumScore(
  snapshots: MomentumSnapshot[],
  direction: "BUY" | "SELL"
): MomentumDetails {
  const emptyResult: MomentumDetails = {
    direction,
    score: 0,
    alignmentScore: 0,
    consistencyScore: 0,
    smoothnessScore: 0,
    latestConfirmationScore: 0,
    trendConsistency: 0,
    spikeRisk: "LOW",
    status: "WARMING_UP",
    sampleCount: snapshots.length,
  };

  if (snapshots.length < MIN_MOMENTUM_SNAPSHOTS) {
    return emptyResult;
  }

  const intervals = [];

  for (let i = 1; i < snapshots.length; i++) {
    const previous = snapshots[i - 1];
    const current = snapshots[i];

    intervals.push({
      priceChange: current.pChange - previous.pChange,
      oiChange: current.avgInOI - previous.avgInOI,
    });
  }

  const totalIntervals = intervals.length;

  const isPriceAligned = (value: number) =>
    direction === "BUY" ? value > 0 : value < 0;

  // 1. Price consistency (35 points).
  const alignedIntervals = intervals.filter(
    (item) => isPriceAligned(item.priceChange)
  ).length;

  const priceConsistency = alignedIntervals / totalIntervals;

  const alignmentScore = priceConsistency * 35;

  // 2. Directional efficiency (25 points).
  const totalMovement = intervals.reduce(
    (sum, item) => sum + Math.abs(item.priceChange),
    0
  );

  const directionalMovement = intervals.reduce(
    (sum, item) =>
      sum +
      (direction === "BUY" ? item.priceChange : -item.priceChange),
    0
  );

  const directionalEfficiency =
    totalMovement > 0
      ? Math.max(0, directionalMovement / totalMovement)
      : 0;

  const consistencyScore = directionalEfficiency * 25;

  // 3. Price smoothness (20 points).
  const absolutePriceMoves = intervals.map((item) =>
    Math.abs(item.priceChange)
  );

  const largestMove = Math.max(...absolutePriceMoves);

  const spikeRatio =
    totalMovement > 0 ? largestMove / totalMovement : 0;

  const smoothnessRatio =
    totalMovement > 0 && totalIntervals > 1
      ? Math.max(
        0,
        Math.min(
          1,
          (1 - spikeRatio) / (1 - 1 / totalIntervals)
        )
      )
      : 0;

  const smoothnessScore = smoothnessRatio * 20;

  // 4. OI strength (10 points).
  // Positive and negative OI movement have equal importance.
  const oiStrength = intervals.map((item) =>
    Math.min(Math.abs(item.oiChange) / 5, 1)
  );

  const oiConfirmationRatio =
    oiStrength.reduce((sum, value) => sum + value, 0) /
    totalIntervals;

  const oiScore = oiConfirmationRatio * 10;

  // 5. Latest interval confirmation (10 points).
  const latest = intervals[intervals.length - 1];

  let latestConfirmationScore = 0;

  if (isPriceAligned(latest.priceChange)) {
    latestConfirmationScore = 7;

    if (Math.abs(latest.oiChange) >= 1) {
      latestConfirmationScore += 3;
    }
  }

  // 6. Final score (100 points).
  const score = Math.round(
    alignmentScore +
    consistencyScore +
    smoothnessScore +
    oiScore +
    latestConfirmationScore
  );

  // 7. Spike risk classification.
  let spikeRisk: "LOW" | "MEDIUM" | "HIGH";

  if (totalMovement === 0) {
    spikeRisk = "LOW";
  } else if (spikeRatio > 0.5) {
    spikeRisk = "HIGH";
  } else if (spikeRatio > 0.35) {
    spikeRisk = "MEDIUM";
  } else {
    spikeRisk = "LOW";
  }

  // 8. Trend consistency.
  const trendConsistency = Math.round(
    (priceConsistency * 0.8 + oiConfirmationRatio * 0.2) * 100
  );

  // 9. Final status.
  let status: MomentumDetails["status"];

  if (spikeRisk === "HIGH") {
    status = "WEAK";
  } else if (score >= 80) {
    status = "STRONG";
  } else if (score >= 65) {
    status = "GOOD";
  } else if (score >= 45) {
    status = "MODERATE";
  } else {
    status = "WEAK";
  }

  return {
    direction,
    score,
    alignmentScore: Math.round(alignmentScore),
    consistencyScore: Math.round(consistencyScore),
    smoothnessScore: Math.round(smoothnessScore),
    latestConfirmationScore,
    trendConsistency,
    spikeRisk,
    status,
    sampleCount: snapshots.length,
  };
}



// Save JSON output
async function saveResult(result: ScannerResult): Promise<void> {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const tempFile = `${OUTPUT_FILE}.tmp`;

  fs.writeFileSync(tempFile, JSON.stringify(result, null, 2), "utf-8");

  fs.renameSync(tempFile, OUTPUT_FILE);

  fs.copyFileSync(
    OUTPUT_FILE,
    "/root/KingdomServices/Projects/TradingCopilotApi/data/combined-oi-price-rank.json"
  );

  log(`Saved output: ${OUTPUT_FILE}`);

  try {
    // Generate stock performance HTML
    await generateStockPerformance();

    console.log("[SUCCESS] Complete stock report generated");
  } catch (error) {
    console.error("[ERROR]", error);
  }
}

async function saveIndexResult(result: ScannerIndexResult): Promise<void> {
  //fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const tempFile = `${INDEX_OUTPUT_FILE}.tmp`;

  fs.writeFileSync(tempFile, JSON.stringify(result, null, 2), "utf-8");

  fs.renameSync(tempFile, INDEX_OUTPUT_FILE);

  // data file
  // Copy to website public folder
  fs.copyFileSync(
    INDEX_OUTPUT_FILE,
    "/var/www/html/tradingcopilot/assets/data/index-rank.json"
  );

  fs.copyFileSync(
    INDEX_OUTPUT_FILE,
    "/root/KingdomServices/Projects/TradingCopilotApi/data/index-rank.json"
  );

  //log(`Saved output: ${INDEX_OUTPUT_FILE}`);

  try {
    // Generate stock performance HTML
    await generateIndexPerformance();

    console.log("[SUCCESS] Complete index report generated");
  } catch (error) {
    console.error("[ERROR]", error);
  }
}

// All scanner
async function runStockPerformanceScanner(): Promise<void> {
  log("========================================");
  log("Starting NSE Combined OI + Price Scanner");

  try {
    //await initializeSession();
    const scraper = new NseScraper();

    // Hit both APIs together.
    const [oiResponse, priceResponse] = await Promise.all([
      scraper.fetchNSEApi(OI_URL),
      scraper.fetchNSEApi(PRICE_URL),
    ]);

    log("Both NSE APIs fetched successfully");

    const oiRecords = extractOIRecords(oiResponse.data);
    const priceRecords = extractPriceRecords(priceResponse.data);

    log(`OI records: ${oiRecords.length}`);
    log(`Price records: ${priceRecords.length}`);

    if (oiRecords.length === 0 || priceRecords.length === 0) {
      fs.writeFileSync(
        path.join(OUTPUT_DIR, "debug-response.json"),
        JSON.stringify({ oiResponse, priceResponse }, null, 2)
      );

      throw new Error(
        "No valid records extracted. Check debug-response.json and update field extraction."
      );
    }

    const rankings = calculateRankings(oiRecords, priceRecords);

    const result: ScannerResult = {
      generatedAt: new Date().toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
      }),
      buy: rankings.buy,
      sell: rankings.sell,
      summary: {
        oiRecords: oiRecords.length,
        priceRecords: priceRecords.length,
        matchedRecords: rankings.matchedRecords,
        buyCount: rankings.buy.length,
        sellCount: rankings.sell.length,
      },
    };

    await saveResult(result);

    log(
      `Matched: ${rankings.matchedRecords} | BUY: ${rankings.buy.length} | SELL: ${rankings.sell.length}`
    );

    console.log("\n========== TOP BUY STOCKS ==========");
    console.table(result.buy);

    console.log("\n========== TOP SELL STOCKS ==========");
    console.table(result.sell);

    log("Scanner completed successfully");
  } catch (error: any) {
    log(`Scanner error: ${error.message}`);

    if (error.response) {
      log(`HTTP status: ${error.response.status}`);
      log(`Response: ${JSON.stringify(error.response.data).slice(0, 1000)}`);
    }
  }
}

async function runIndexPerformanceScanner(): Promise<void> {
  log("========================================");
  log("Starting NSE Sector + Index Scanner");

  try {
    // await initializeSession();

    // Hit both APIs together.
    const scraper = new NseScraper();
    const [indexResponse] = await Promise.all([scraper.fetchNSEApi(INDEX_URL)]);

    log("NSE Index APIs fetched successfully");

    const indexRecords = indexResponse.data;

    log(`Index records: ${indexRecords.length}`);

    if (indexRecords.length === 0) {
      fs.writeFileSync(
        path.join(OUTPUT_DIR, "index-debug-response.json"),
        JSON.stringify({ indexResponse }, null, 2)
      );

      throw new Error(
        "No valid records extracted. Check index-debug-response.json and update field extraction."
      );
    }

    const rankings = calculateIndexRankings(indexRecords);

    const result: ScannerIndexResult = {
      generatedAt: new Date().toLocaleString("en-IN", {
        timeZone: "Asia/Kolkata",
      }),
      indexRank: rankings,
    };

    await saveIndexResult(result);

    log(`Result Index Count : ${rankings.length}`);

    console.log("\n========== TOP INDEX KEY ==========");
    console.table(rankings);

    log("Index Scanner completed successfully");
  } catch (error: any) {
    log(`Index Scanner error: ${error.message}`);

    if (error.response) {
      log(`HTTP status: ${error.response.status}`);
      log(`Response: ${JSON.stringify(error.response.data).slice(0, 1000)}`);
    }
  }
}

// Prevent overlapping runs.
let isRunning = false;

async function safeRun(): Promise<void> {
  if (isRunning) {
    log("Previous scan still running. Skipping this cycle.");
    return;
  }

  isRunning = true;

  try {
    await runStockPerformanceScanner();
    await runIndexPerformanceScanner();
  } finally {
    isRunning = false;
  }
}

// Start scanner
async function start(): Promise<void> {
  log("NSE Combined Scanner started");

  if (RUN_ON_START) {
    await safeRun();
    await stockPCRScanner();
  }

  // Every 3 minutes, IST.
  cron.schedule(
    "*/3 9-14 * * 1-5",
    () => {
      console.log("Scanner is running ", new Date().toLocaleTimeString());
      void safeRun();
    },
    {
      timezone: "Asia/Kolkata",
    }
  );

  log("Cron scheduled: Every 3 minutes (Asia/Kolkata)");

  try {
    // 11:17 AM Monday to Friday
    cron.schedule("*/17 9-14 * * 1-5",
      async () => {
        await stockPCRScanner();
        log("Cron scheduled: Every 11:17 minutes (Asia/Kolkata)");
        console.log("Stock PCR scanner completed successfully");
      },
      {
        timezone: "Asia/Kolkata",
      }
    );
  } catch (error) {
    console.error("Stock PCR scanner failed:", error);
  }
}

start();
