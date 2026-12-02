
import * as fs from "fs/promises";
import * as path from "path";

interface Index {
    index: string;
    indexSymbol: string;
    percentChange: number;
    variation: number
}

interface IndexPerformance {
    generatedAt: string;
    indexRank: Index[];
}

// Configuration
const INPUT_JSON =
    "/root/KingdomServices/Projects/TradDetector-FutureStock/output/index-rank.json";

const OUTPUT_HTML =
    "/var/www/html/tradingcopilot/pages/indexperformance.html";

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

async function generateTable(indexs: any[]): Promise<string> {

    const rows = indexs.map((indexData, index) => `
        <tr>
            <td>${index + 1}</td>

            <td>${escapeHtml(indexData.index)}</td>

            <td class="${Number(indexData.percentChange) >= 0 ? "positive" : "negative"}">
                ${formatNumber(indexData.percentChange)}%
            </td>

            <td>${formatNumber(indexData.variation)}</td>

            <td>
                <span class="badge ${Number(indexData.percentChange) >= 0 ? "badge-green" : "badge-red"}">
                ${Number(indexData.percentChange) >= 0 ? "Advance" : "Decline"}
                </span>
            </td>
        </tr>
    `).join("");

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
                    ${rows || `
                        <tr>
                            <td colspan="5">No records found</td>
                        </tr>
                    `}
                </tbody>
            </table>

        </div>
    `;
}

async function generateHTML(data: any): Promise<string> {

    const excludedIndexes: string[] = [
        "Nifty Vix",
        "NIFTY50 TR 2X LEVERAGE",
        "NIFTY50 PR 2X LEVERAGE"
    ];
    
    data.indexRank = data.indexRank.filter(
        (item: any) => !excludedIndexes.includes(item.index)
    );

    const indexData = data.indexRank.slice(0, 18);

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
            recursive: true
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

// Execute
generateIndexPerformance().catch(() => {
    process.exitCode = 1;
});
