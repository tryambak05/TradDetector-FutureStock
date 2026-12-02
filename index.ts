import axios, { AxiosInstance } from "axios";
import cron from "node-cron";
import fs from "fs";
import path from "path";
import { generateStockPerformance } from "./generate-stock-performance";
import { generateIndexPerformance } from "./generate-index-performance";

interface OIRecord {
  symbol: string;
  avgInOI: number;
}

interface PriceRecord {
  symbol: string;
  pChange: number;
}

interface RankedStock {
  symbol: string;
  pChange: number;
  avgInOI: number;
  priceRank: number;
  oiRank: number;
  combinedRank: number;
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

const TOP_COUNT = 30;

// Change to false if you don't want an immediate scan on startup.
let RUN_ON_START = false;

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

// NSE request configuration
const nseClient: AxiosInstance = axios.create({
  timeout: 25000,
  headers: {
    "User-Agent":
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/130.0.0.0 Safari/537.36",
    Accept: "application/json, text/plain, */*",
    "Accept-Language": "en-US,en;q=0.9",
    Referer: "https://www.nseindia.com/",
    Origin: "https://www.nseindia.com",
    Connection: "keep-alive",
  },
});

let nseCookies = "";

function log(message: string): void {
  console.log(
    `[${new Date().toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
    })}] ${message}`
  );
}

// Initialize NSE session and collect cookies.
async function initializeSession(): Promise<void> {
  try {
    const response = await nseClient.get("https://www.nseindia.com/");

    const cookies = response.headers["set-cookie"];

    if (cookies) {
      nseCookies = cookies
        .map((cookie: string) => cookie.split(";")[0])
        .join("; ");
    }

    log("NSE session initialized");
  } catch (error: any) {
    log(`NSE session initialization warning: ${error.message}`);
  }
}

// Request NSE API
async function fetchNSE(url: string): Promise<any> {
  const response = await nseClient.get(url, {
    headers: {
      Cookie: nseCookies,
    },
  });

  const cookies = response.headers["set-cookie"];

  if (cookies) {
    const newCookies = cookies.map((cookie: string) => cookie.split(";")[0]);

    const existing = new Map<string, string>();

    for (const cookie of nseCookies.split("; ")) {
      if (cookie) {
        const [key] = cookie.split("=");
        existing.set(key, cookie);
      }
    }

    for (const cookie of newCookies) {
      const [key] = cookie.split("=");
      existing.set(key, cookie);
    }

    nseCookies = [...existing.values()].join("; ");
  }

  return response.data;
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
  // Create OI lookup by symbol.
  const oiMap = new Map<string, number>();

  for (const item of oiRecords) {
    oiMap.set(item.symbol, item.avgInOI);
  }

  // Match symbols between both APIs.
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

  // BUY: highest positive pChange gets rank 1.
  const buyPriceSorted = [...matched].sort((a, b) => b.pChange - a.pChange);

  // SELL: lowest / most negative pChange gets rank 1.
  const sellPriceSorted = [...matched].sort((a, b) => a.pChange - b.pChange);

  // Higher avgInOI gets rank 1.
  const oiSorted = [...matched].sort((a, b) => b.avgInOI - a.avgInOI);

  const oiRankMap = new Map<string, number>();

  oiSorted.forEach((item, index) => {
    oiRankMap.set(item.symbol, index + 1);
  });

  function createRankedList(priceSorted: typeof matched): RankedStock[] {
    return priceSorted
      .map((item, index) => {
        const priceRank = index + 1;
        const oiRank = oiRankMap.get(item.symbol)!;

        return {
          symbol: item.symbol,
          pChange: item.pChange,
          avgInOI: item.avgInOI,
          priceRank,
          oiRank,
          combinedRank: priceRank + oiRank,
        };
      })
      .sort(
        (a, b) =>
          a.combinedRank - b.combinedRank ||
          (priceSorted === buyPriceSorted
            ? b.pChange - a.pChange
            : a.pChange - b.pChange) ||
          b.avgInOI - a.avgInOI
      )
      .slice(0, TOP_COUNT);
  }

  // BUY candidates must have positive price change.
  const buyCandidates = matched.filter((item) => item.pChange > 0);

  // SELL candidates must have negative price change.
  const sellCandidates = matched.filter((item) => item.pChange < 0);

  const buy = createRankedList(
    [...buyCandidates].sort((a, b) => b.pChange - a.pChange)
  );

  const sell = createRankedList(
    [...sellCandidates].sort((a, b) => a.pChange - b.pChange)
  );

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

// Save JSON output
async function saveResult(result: ScannerResult): Promise<void> {
  fs.mkdirSync(OUTPUT_DIR, { recursive: true });

  const tempFile = `${OUTPUT_FILE}.tmp`;

  fs.writeFileSync(tempFile, JSON.stringify(result, null, 2), "utf-8");

  fs.renameSync(tempFile, OUTPUT_FILE);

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
    await initializeSession();

    // Hit both APIs together.
    const [oiResponse, priceResponse] = await Promise.all([
      fetchNSE(OI_URL),
      fetchNSE(PRICE_URL),
    ]);

    log("Both NSE APIs fetched successfully");

    const oiRecords = extractOIRecords(oiResponse);
    const priceRecords = extractPriceRecords(priceResponse);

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
    const [indexResponse] = await Promise.all([fetchNSE(INDEX_URL)]);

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
  }

  // Every 5 minutes, IST.
  cron.schedule(
    "*/5 9-14 * * 1-5",
    () => {
      console.log("Scanner is running ", new Date().toLocaleTimeString());
      void safeRun();
    },
    {
      timezone: "Asia/Kolkata",
    }
  );

  log("Cron scheduled: Every 5 minutes (Asia/Kolkata)");
}

start();
