import axios from "axios";
import * as fs from "fs";
import * as path from "path";

import { generateStockPCRRatio } from "./generate-stock-pcr-ratio";
import { NseScraper } from "./nse";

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

    const isSaved = safeWriteFile(
      PCR_JSON_FILE,
      JSON.stringify(sortedResults, null, 2)
    );
    
    if (isSaved) {
      fs.copyFileSync(
        PCR_JSON_FILE,
          "/root/KingdomServices/Projects/TradingCopilotApi/data/pcr.json"
        );
      await generateStockPCRRatio();
    }
  } catch (error: any) {
    console.error("PCR FILE WRITE ERROR:", error);
    console.error("Error Code:", error.code);
    console.error("Error Message:", error.message);
    console.error("Stack:", error.stack);
  }
}

function safeWriteFile(
  filePath: string,
  content: string
): boolean {
  try {
    const directory = path.dirname(filePath);

    // Ensure directory exists
    fs.mkdirSync(directory, { recursive: true });

    // Create unique temporary filename
    const tempFile = `${filePath}.${process.pid}.tmp`;

    // Write temporary file
    fs.writeFileSync(tempFile, content, "utf-8");

    // Atomically replace original file
    fs.renameSync(tempFile, filePath);

    console.log(`File successfully saved: ${filePath}`);

    return true;

  } catch (error) {
    console.error("File write failed:", filePath, error);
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
