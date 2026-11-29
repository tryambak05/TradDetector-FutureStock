
import * as fs from "fs/promises";
import * as path from "path";

interface Stock {
    symbol: string;
    pChange: number;
    avgInOI: number;
    priceRank: number;
    oiRank: number;
    combinedRank: number;
}

interface StockSummary {
    oiRecords: number;
    priceRecords: number;
    matchedRecords: number;
    buyCount: number;
    sellCount: number;
}

interface StockPerformance {
    generatedAt: string;
    buy: Stock[];
    sell: Stock[];
    summary: StockSummary;
}

// Configuration
const INPUT_JSON =
    "/root/KingdomServices/Projects/TradDetector-FutureStock/output/combined-oi-price-rank.json";

const OUTPUT_HTML =
    "/var/www/html/tradingcopilot/pages/stockperformance.html";

const REFRESH_SECONDS = 305;

// HTML encoding
function escapeHtml(value: unknown): string {
    return String(value ?? "").replace(/[&<>"']/g, char => ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
    })[char]!);
}

// Number formatting
function formatNumber(value: number, decimals = 2): string {
    const number = Number(value);
    return Number.isFinite(number) ? number.toFixed(decimals) : "-";
}

function generateTable(stocks: any[], type: string): string {

    const isBuy = type === "BUY";

    const rows = stocks.map((stock, index) => `
        <tr>
            <td>${index + 1}</td>

            <td>${escapeHtml(stock.symbol)}</td>

            <td class="${Number(stock.pChange) >= 0 ? "positive" : "negative"}">
                ${formatNumber(stock.pChange)}%
            </td>

            <td>${formatNumber(stock.avgInOI)}</td>

            <td>${escapeHtml(stock.priceRank)}</td>

            <td>${escapeHtml(stock.oiRank)}</td>

            <td>${escapeHtml(stock.combinedRank)}</td>

            <td>
                <span class="badge ${isBuy ? "badge-green" : "badge-red"}">
                    ${type}
                </span>
            </td>
        </tr>
    `).join("");

    return `
        <div class="card table-wrap">

            <h2>${type} STOCKS (${stocks.length})</h2>

            <table>
                <thead>
                    <tr>
                        <th>#</th>
                        <th>SYMBOL</th>
                        <th>PRICE CHANGE</th>
                        <th>AVG OI</th>
                        <th>PRICE RANK</th>
                        <th>OI RANK</th>
                        <th>COMBINED RANK</th>
                        <th>STATUS</th>
                    </tr>
                </thead>

                <tbody>
                    ${rows || `
                        <tr>
                            <td colspan="8">No records found</td>
                        </tr>
                    `}
                </tbody>
            </table>

        </div>
    `;
}

function generateHTML(data: any): string {

    const summary = data.summary || {};

    const buy = Array.isArray(data.buy) ? [...data.buy] : [];
    const sell = Array.isArray(data.sell) ? [...data.sell] : [];

    buy.sort((a, b) => Number(a.combinedRank) - Number(b.combinedRank));
    sell.sort((a, b) => Number(a.combinedRank) - Number(b.combinedRank));

    const generatedAt = escapeHtml(data.generatedAt || "Unknown");

    return `
        <section class="page" id="stock-performance">

            <div class="page-heading">
                <div>
                    <h1>Stock Performance</h1>
                    <p>Combined Price and Open Interest Analysis</p>
                </div>
            </div>

            <div class="card">
                <h3>Market Summary</h3>

                <p>OI Records: <strong>${Number(summary.oiRecords) || 0}</strong></p>

                <p>Price Records: <strong>${Number(summary.priceRecords) || 0}</strong></p>

                <p>Matched Records: <strong>${Number(summary.matchedRecords) || 0}</strong></p>

                <p>BUY Stocks: <strong class="positive">${buy.length}</strong></p>

                <p>SELL Stocks: <strong class="negative">${sell.length}</strong></p>

                <p>Generated: ${generatedAt}</p>
            </div>
<br/>
            <div style="display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px; align-items: start;">

                ${generateTable(buy, "BUY")}

                ${generateTable(sell, "SELL")}

            </div>

        </section>
    `;
}



// Main async function
export async function generateStockPerformance(): Promise<void> {

    try {

        console.log("[INFO] Starting stock performance generation...");

        // Read JSON asynchronously
        const rawData = await fs.readFile(INPUT_JSON, "utf8");

        const data: StockPerformance = JSON.parse(rawData);

        if (!Array.isArray(data.buy) || !Array.isArray(data.sell)) {
            throw new Error("Invalid JSON: BUY/SELL arrays missing");
        }

        // Generate HTML
        const html = generateHTML(data);

        // Ensure output directory exists
        await fs.mkdir(path.dirname(OUTPUT_HTML), {
            recursive: true
        });

        // Write temporary HTML file
        const tempFile = `${OUTPUT_HTML}.tmp`;

        await fs.writeFile(tempFile, html, "utf8");

        // Atomic replacement
        await fs.rename(tempFile, OUTPUT_HTML);

        console.log("[SUCCESS] Stock performance HTML generated");
        console.log(`[INFO] Output: ${OUTPUT_HTML}`);
        console.log(`[INFO] BUY: ${data.buy.length}`);
        console.log(`[INFO] SELL: ${data.sell.length}`);
        console.log(`[INFO] Generated At: ${data.generatedAt}`);

    } catch (error) {

        console.error(
            "[ERROR] Stock performance generation failed:",
            error instanceof Error ? error.message : error
        );

        throw error;
    }
}

// Execute
generateStockPerformance().catch(() => {
    process.exitCode = 1;
});
