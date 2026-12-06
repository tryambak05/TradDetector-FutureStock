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

const NSE_BASE_URL = "https://www.nseindia.in";
const TIMEZONE = "Asia/Kolkata";

async function getOptionChainSummary(
  symbol: string,
  expiry: string
): Promise<OptionChainSummary | null> {
  try {
    const response = await axios.get(`${NSE_BASE_URL}/api/option-chain-v3`, {
      params: {
        type: "Equity",
        symbol: symbol.toUpperCase(),
        expiry,
      },
      headers: {
        "User-Agent": "Mozilla/5.0",
        Accept: "application/json, text/plain, */*",
        Referer: "https://www.nseindia.in/option-chain",
        Origin: NSE_BASE_URL,
      },
      timeout: 15000,
    });

    const data = response.data;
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

async function stockPCRScanner(): Promise<void> {
  const OUTPUT_DIR = path.join(process.cwd(), "output");
  const OUTPUT_FILE = path.join(OUTPUT_DIR, "combined-oi-price-rank.json");
  const PCR_JSON_FILE = path.join(OUTPUT_DIR, "pcr.json");

  const data: CombinedRankData = JSON.parse(
    fs.readFileSync(OUTPUT_FILE, "utf-8")
  );

  const symbolsFixed = ["UNOMINDA"];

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

  console.log(JSON.stringify(sortedResults, null, 2));

  // Save JSON file
  fs.writeFileSync(
    PCR_JSON_FILE,
    JSON.stringify(sortedResults, null, 2),
    "utf-8"
  );

  console.log(`PCR JSON saved: ${PCR_JSON_FILE}`);

  // Generate PCR HTML
  await generateStockPCRRatio();
}


const OI_URL =
  "https://www.nseindia.in/api/live-analysis-oi-spurts-underlyings";

const PRICE_URL =
  "https://www.nseindia.in/api/NextApi/apiClient/marketWatchApi?functionName=getIndicesData&symbol=SECURITIES%20IN%20F%26O";

const INDEX_URL = "https://www.nseindia.in/api/allIndices";


(async () => {
  try {
    const scraper = new NseScraper();

    const latestStock: any[] = await scraper.fetchNSEApi(
      PRICE_URL
    );

    console.log("Latest Stock:", JSON.stringify(latestStock));

    console.log("Test");
  } catch (error) {
    console.error("Error:", error);
  }
})();