import * as fs from "fs/promises";
import * as path from "path";

interface Index {
  index: string;
  indexSymbol: string;
  percentChange: number;
  variation: number;
  last: number;
}

interface IndexPerformance {
  generatedAt: string;
  indexRank: Index[];
}

// Configuration
const INPUT_JSON =
  "/root/KingdomServices/Projects/TradDetector-FutureStock/output/index-rank.json";

const OUTPUT_HTML = "/var/www/html/tradingcopilot/pages/indexperformance.html";

const REFRESH_SECONDS = 305;

// HTML encoding
function escapeHtml(value: unknown): string {
  return String(value ?? "").replace(
    /[&<>"']/g,
    (char) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      }[char]!)
  );
}

// Number formatting
function formatNumber(value: number, decimals = 2): string {
  const number = Number(value);
  return Number.isFinite(number) ? number.toFixed(decimals) : "-";
}

async function generateTable(indexs: any[]): Promise<string> {
  const rows = indexs
    .map(
      (indexData, index) => `
        <tr>
            <td>${index + 1}</td>

            <td>${escapeHtml(indexData.index)}</td>

            <td class="${
              Number(indexData.percentChange) >= 0 ? "positive" : "negative"
            }">
                ${formatNumber(indexData.percentChange)}%
            </td>

            <td>${formatNumber(indexData.variation)}</td>

            <td>
                <span class="badge ${
                  Number(indexData.percentChange) >= 0
                    ? "badge-green"
                    : "badge-red"
                }">
                ${Number(indexData.percentChange) >= 0 ? "Advance" : "Decline"}
                </span>
            </td>
        </tr>
    `
    )
    .join("");

  return `
        <div class="card table-wrap">

            <h2>Advance/ Decline Index (${indexs.length})</h2>

            <table>
                <thead>
                    <tr>
                        <th>#</th>
                        <th>Name</th>
                        <th>%CHANGE</th>
                        <th>CHANGE</th>
                        <th>STATUS</th>
                    </tr>
                </thead>

                <tbody>
                    ${
                      rows ||
                      `
                        <tr>
                            <td colspan="5">No records found</td>
                        </tr>
                    `
                    }
                </tbody>
            </table>

        </div>
    `;
}

async function generateHTML(data: any): Promise<string> {
  const excludedIndexes: string[] = getIndices();

  data.indexRank = data.indexRank.filter(
    (item: any) => !excludedIndexes.includes(item.index)
  );

  const indexData = data.indexRank.slice(0, 20);

  const generatedAt = escapeHtml(data.generatedAt || "Unknown");

  return `
        <section class="page" id="index-performance">

            <div class="page-heading">
                <div>
                    <h1>Index Performance</h1>
                </div>
            </div>

            <div class="card">
                <h3>Index Market Summary</h3>

                <p>Generated: ${generatedAt}</p>
            </div>
<br/>
${await generateTable(indexData)}
        </section>
    `;
}

// Main async function
export async function generateIndexPerformance(): Promise<void> {
  try {
    console.log("[INFO] Starting index performance generation...");

    // Read JSON asynchronously
    const rawData = await fs.readFile(INPUT_JSON, "utf8");

    const data: IndexPerformance = JSON.parse(rawData);

    if (!Array.isArray(data.indexRank)) {
      throw new Error("Invalid JSON: Index arrays missing");
    }

    // Generate HTML
    const html = await generateHTML(data);

    // Ensure output directory exists
    await fs.mkdir(path.dirname(OUTPUT_HTML), {
      recursive: true,
    });

    // Write temporary HTML file
    const tempFile = `${OUTPUT_HTML}.tmp`;

    await fs.writeFile(tempFile, html, "utf8");

    // Atomic replacement
    await fs.rename(tempFile, OUTPUT_HTML);

    console.log("[SUCCESS] Stock performance HTML generated");
    console.log(`[INFO] Output: ${OUTPUT_HTML}`);
    console.log(`[INFO] Index Records: ${data.indexRank.length}`);
    console.log(`[INFO] Generated At: ${data.generatedAt}`);
  } catch (error) {
    console.error(
      "[ERROR] Index performance generation failed:",
      error instanceof Error ? error.message : error
    );

    throw error;
  }
}

function getIndices(): string[] {
    return [
        "NIFTY50 TR 2X LEVERAGE",
        "NIFTY50 PR 2X LEVERAGE",
        "NIFTY 100",
        "NIFTY 200",
        "NIFTY 500",
        "NIFTY MIDCAP 50",
        "NIFTY MIDCAP 100",
        "NIFTY SMALLCAP 100",
        "NIFTY MIDCAP 150",
        "NIFTY SMALLCAP 50",
        "NIFTY SMALLCAP 250",
        "NIFTY MIDSMALLCAP 400",
        "NIFTY500 MULTICAP 50:25:25",
        "NIFTY LARGEMIDCAP 250",
        "NIFTY MICROCAP 250",
        "NIFTY500 LARGEMIDSMALL EQUAL-CAP WEIGHTED",
        "NIFTY SMALLCAP 500",
        "NIFTY MIDSMALLCAP400 50:50",
        "NIFTY MIDSMALL HEALTHCARE",
        "NIFTY FINANCIAL SERVICES EX-BANK",
        "NIFTY MIDSMALL FINANCIAL SERVICES",
        "NIFTY MIDSMALL IT & TELECOM",
        "NIFTY500 HEALTHCARE",
        "NIFTY FINANCIAL SERVICES 25/50",
        "NIFTY DIVIDEND OPPORTUNITIES 50",
        "NIFTY GROWTH SECTORS 15",
        "NIFTY100 QUALITY 30",
        "NIFTY50 VALUE 20",
        "NIFTY50 TR 2X LEVERAGE",
        "NIFTY50 PR 2X LEVERAGE",
        "NIFTY50 TR 1X INVERSE",
        "NIFTY50 PR 1X INVERSE",
        "NIFTY50 DIVIDEND POINTS",
        "NIFTY ALPHA 50",
        "NIFTY50 EQUAL WEIGHT",
        "NIFTY100 EQUAL WEIGHT",
        "NIFTY100 LOW VOLATILITY 30",
        "NIFTY200 QUALITY 30",
        "NIFTY ALPHA LOW-VOLATILITY 30",
        "NIFTY200 MOMENTUM 30",
        "NIFTY MIDCAP150 QUALITY 50",
        "NIFTY200 ALPHA 30",
        "NIFTY MIDCAP150 MOMENTUM 50",
        "NIFTY500 MOMENTUM 50",
        "NIFTY MIDSMALLCAP400 MOMENTUM QUALITY 100",
        "NIFTY SMALLCAP250 MOMENTUM QUALITY 100",
        "NIFTY TOP 10 EQUAL WEIGHT",
        "NIFTY ALPHA QUALITY LOW-VOLATILITY 30",
        "NIFTY ALPHA QUALITY VALUE LOW-VOLATILITY 30",
        "NIFTY HIGH BETA 50",
        "NIFTY LOW VOLATILITY 50",
        "NIFTY QUALITY LOW-VOLATILITY 30",
        "NIFTY SMALLCAP250 QUALITY 50",
        "NIFTY TOP 15 EQUAL WEIGHT",
        "NIFTY100 ALPHA 30",
        "NIFTY200 VALUE 30",
        "NIFTY500 EQUAL WEIGHT",
        "NIFTY500 MULTICAP MOMENTUM QUALITY 50",
        "NIFTY500 VALUE 50",
        "NIFTY TOP 20 EQUAL WEIGHT",
        "NIFTY500 QUALITY 50",
        "NIFTY500 LOW VOLATILITY 50",
        "NIFTY500 MULTIFACTOR MQVLV 50",
        "NIFTY50 USD",
        "NIFTY500 FLEXICAP QUALITY 30",
        "NIFTY TOTAL MARKET MOMENTUM QUALITY 50",
        "NIFTY100 LIQUID 15",
        "NIFTY MIDCAP LIQUID 15",
        "NIFTY100 ESG SECTOR LEADERS",
        "NIFTY100 ESG",
        "NIFTY INDIA CORPORATE GROUP INDEX - TATA GROUP 25% CAP",
        "NIFTY500 MULTICAP INDIA MANUFACTURING 50:30:20",
        "NIFTY500 MULTICAP INFRASTRUCTURE 50:30:20",
        "NIFTY EV & NEW AGE AUTOMOTIVE",
        "NIFTY INDIA NEW AGE CONSUMPTION",
        "NIFTY INDIA SELECT 5 CORPORATE GROUPS (MAATR)",
        "NIFTY100 ENHANCED ESG",
        "NIFTY IPO",
        "NIFTY MIDSMALL INDIA CONSUMPTION",
        "NIFTY NON-CYCLICAL CONSUMER",
        "NIFTY RURAL",
        "NIFTY SHARIAH 25",
        "NIFTY TRANSPORTATION & LOGISTICS",
        "NIFTY50 SHARIAH",
        "NIFTY500 SHARIAH",
        "NIFTY SME EMERGE",
        "NIFTY CONGLOMERATE 50",
        "NIFTY 8-13 YR G-SEC",
        "NIFTY 10 YR BENCHMARK G-SEC",
        "NIFTY 10 YR BENCHMARK G-SEC (CLEAN PRICE)",
        "NIFTY 4-8 YR G-SEC INDEX",
        "NIFTY 11-15 YR G-SEC INDEX",
        "NIFTY 15 YR AND ABOVE G-SEC INDEX",
        "NIFTY COMPOSITE G-SEC INDEX",
        "NIFTY BHARAT BOND INDEX - APRIL 2030",
        "NIFTY BHARAT BOND INDEX - APRIL 2031",
        "NIFTY BHARAT BOND INDEX - APRIL 2032",
        "NIFTY BHARAT BOND INDEX - APRIL 2033",
      ];
  }

// Execute
generateIndexPerformance().catch(() => {
  process.exitCode = 1;
});
