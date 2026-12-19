import axios from "axios";
import * as fs from "fs";
import * as path from "path";
import { randomBytes } from "crypto";

const fsp = fs.promises;

import { generateStockPCRRatio } from "./generate-stock-pcr-ratio";
import { NseScraper } from "./nse";
import { generateStockPCRDivergence } from "./generate-stock-pcr-divergence";

interface OptionChainSummary {
  symbol: string;
  expiry: string;
  type: string;

  CE: {
    totOI: number;
    totVol: number;
  };

  PE: {
    totOI: number;
    totVol: number;
  };

  oiPCR: number;
  volumePCR: number;
}

interface RankedStock {
  symbol: string;
  pChange: number;
  avgInOI: number;
  priceRank: number;
  oiRank: number;
  combinedRank: number;
}

interface CombinedRankData {
  generatedAt: string;
  buy: RankedStock[];
  sell: RankedStock[];
}

// PCR Divergence
interface PCRRecord {
  symbol: string;
  expiry: string;
  type: string;
  oiPCR: number;
  volumePCR: number;
}

const HIGH_VOLUME_THRESHOLD = 90000;

interface PCRDivergenceRecord extends PCRRecord {
  rank: number;
  higherRatio: number;
  highVolume: boolean;
}

const NSE_OPTION_CHAIN_URL =
  "https://www.nseindia.in/api/option-chain-v3?type=Equity&symbol=${symbol}&expiry=${expiry}";
const TIMEZONE = "Asia/Kolkata";

async function getOptionChainSummary(
  symbol: string,
  expiry: string
): Promise<OptionChainSummary | null> {
  try {
    const url = NSE_OPTION_CHAIN_URL.replace(
      "${symbol}",
      encodeURIComponent(symbol)
    ).replace("${expiry}", encodeURIComponent(expiry));
    console.log(`\n\n ${url}`);
    var scraper = new NseScraper();

    const [nseOptionChainResponse] = await Promise.all([
      scraper.fetchNSEApi(url),
    ]);

    const data = nseOptionChainResponse;
    const records = data.filtered ?? data.records ?? data;

    const ceOI = Number(records.CE?.totOI ?? 0);
    const ceVol = Number(records.CE?.totVol ?? 0);

    const peOI = Number(records.PE?.totOI ?? 0);
    const peVol = Number(records.PE?.totVol ?? 0);

    return {
      symbol: symbol.toUpperCase(),
      expiry,
      type: "",

      CE: {
        totOI: ceOI,
        totVol: ceVol,
      },

      PE: {
        totOI: peOI,
        totVol: peVol,
      },

      oiPCR: ceOI > 0 ? Number((peOI / ceOI).toFixed(3)) : 0,

      volumePCR: ceVol > 0 ? Number((peVol / ceVol).toFixed(3)) : 0,
    };
  } catch (error: any) {
    console.error(
      `Option chain error for ${symbol}:`,
      error.response?.status || error.message
    );

    return null;
  }
}

export async function stockPCRScanner(): Promise<void> {
  try {
    const OUTPUT_DIR = path.join(process.cwd(), "output");
    const OUTPUT_FILE = path.join(OUTPUT_DIR, "combined-oi-price-rank.json");
    const PCR_JSON_FILE = path.join(OUTPUT_DIR, "pcr.json");
    const PCR_DIVERGENCE_JSON_FILE = path.join(OUTPUT_DIR, "pcr-divergence.json");


    const data: CombinedRankData = JSON.parse(
      fs.readFileSync(OUTPUT_FILE, "utf-8")
    );

    const buySymbolsTest = ["VMM"];
    const sellSymbolsTest = ["PAYTM"];

    const buySymbols: string[] = data.buy.map((stock) => stock.symbol);

    const sellSymbols: string[] = data.sell.map((stock) => stock.symbol);

    console.log("Buy Symbols:", buySymbols);
    console.log("Sell Symbols:", sellSymbols);

    const expiry = "29-Dec-2026";

    const results: OptionChainSummary[] = [];

    // Process BUY stocks
    for (const symbol of buySymbols) {
      const result = await getOptionChainSummary(symbol, expiry);

      if (result) {
        results.push({
          ...result,
          type: "BUY",
        });
      }

      // Delay between NSE requests
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    // Process SELL stocks
    for (const symbol of sellSymbols) {
      const result = await getOptionChainSummary(symbol, expiry);

      if (result) {
        results.push({
          ...result,
          type: "SELL",
        });
      }

      // Delay between NSE requests
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }

    // Sort by OI PCR - Highest to Lowest
    const sortedResults = results.sort((a, b) => b.oiPCR - a.oiPCR);

    const sortedOutput = JSON.stringify(sortedResults, null, 2);
    console.log(sortedOutput);

    const isSavedPCRRation = await safeWriteFile(
      PCR_JSON_FILE,
      JSON.stringify(sortedResults, null, 2)
    );

    if (isSavedPCRRation) {
      fs.copyFileSync(
        PCR_JSON_FILE,
        "/root/KingdomServices/Projects/TradingCopilotApi/data/pcr.json"
      );
      await generateStockPCRRatio();
    }

    // PCR Divergence Report
    const resultPCRDivergence: PCRDivergenceRecord[] = await generatePCRDivergence(sortedResults);

    const isSavedPCRDivergence = await safeWriteFile(
      PCR_DIVERGENCE_JSON_FILE,
      JSON.stringify(resultPCRDivergence, null, 2)
    );

    if (isSavedPCRDivergence) {
      fs.copyFileSync(
        PCR_DIVERGENCE_JSON_FILE,
        "/root/KingdomServices/Projects/TradingCopilotApi/data/pcr-divergence.json"
      );
      await generateStockPCRDivergence();
    }

  } catch (error: any) {
    console.error("PCR FILE WRITE ERROR:", error);
    console.error("Error Code:", error.code);
    console.error("Error Message:", error.message);
    console.error("Stack:", error.stack);
  }
}

async function generatePCRDivergence(
  records: OptionChainSummary[],
  minRatio = 1.5
): Promise<PCRDivergenceRecord[]> {
  return records
    .filter((item) => item && item.symbol)
    .map((item) => {
      const ceOI = (item.CE && item.CE.totOI) || 0;
      const peOI = (item.PE && item.PE.totOI) || 0;
      const ceVol = (item.CE && item.CE.totVol) || 0;
      const peVol = (item.PE && item.PE.totVol) || 0;

      return {
        symbol: item.symbol,
        expiry: item.expiry,
        type: item.type,
        oiPCR: ceOI > 0 ? peOI / ceOI : item.oiPCR || 0,
        volumePCR: ceVol > 0 ? peVol / ceVol : item.volumePCR || 0,
        highVolume:
          ceVol > HIGH_VOLUME_THRESHOLD || peVol > HIGH_VOLUME_THRESHOLD,
      };
    })
    .filter((item) => item.oiPCR > 0 && item.volumePCR > 0)
    .map((item) => ({
      ...item,
      higherRatio: Math.max(
        item.oiPCR / item.volumePCR,
        item.volumePCR / item.oiPCR
      ),
    }))
    .filter((item) => item.higherRatio >= minRatio)
    .sort((a, b) => b.higherRatio - a.higherRatio)
    .map((item, index) => ({
      ...item,
      rank: index + 1,
      higherRatio: Number(item.higherRatio.toFixed(3)),
    }));
}

async function safeWriteFile(
  filePath: string,
  content: string
): Promise<boolean> {
  const tempFile = `${filePath}.${process.pid}.${randomBytes(4).toString("hex")}.tmp`;

  try {
    await fsp.mkdir(path.dirname(filePath), { recursive: true });
    await fsp.writeFile(tempFile, content, "utf-8");
    await fsp.rename(tempFile, filePath);

    console.log(`File successfully saved: ${filePath}`);
    return true;

  } catch (error) {
    console.error("File write failed:", filePath, error);

    try {
      await fsp.unlink(tempFile);
    } catch (e) {
      // temp file may not exist, ignore
    }

    return false;
  }
}

// (async () => {
//   try {
//     console.log("PCR Scanner Started");

//     await stockPCRScanner();

//     console.log("PCR Scanner Completed");

//     process.exitCode = 0;
//   } catch (error) {
//     console.error("PCR Scanner Failed:", error);
//     process.exitCode = 1;
//   }
// })();
