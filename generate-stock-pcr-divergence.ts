import fs from "fs";
import path from "path";
import { randomBytes } from "crypto";

const fsp = fs.promises;

const PCR_JSON_FILE =
    "/root/KingdomServices/Projects/TradDetector-FutureStock/output/pcr.json";

const PCR_DIVERGENCE_HTML_FILE =
    "/var/www/html/tradingcopilot/pages/stockpcrdivergence.html";

const MIN_RATIO = 1.5;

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

function escapeHtml(value: string): string {
    return value.replace(
        /[&<>"']/g,
        (char) =>
        ({
            "&": "&amp;",
            "<": "&lt;",
            ">": "&gt;",
            '"': "&quot;",
            "'": "&#39;",
        }[char] || char)
    );
}

async function fileExists(filePath: string): Promise<boolean> {
    try {
        await fsp.access(filePath);
        return true;
    } catch (e) {
        return false;
    }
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

async function generatePCRDivergence(
    records: OptionChainSummary[],
    minRatio = MIN_RATIO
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

export async function generateStockPCRDivergence(): Promise<void> {
    try {
        if (!(await fileExists(PCR_JSON_FILE))) {
            console.error("PCR JSON file not found:", PCR_JSON_FILE);
            return;
        }

        const raw = await fsp.readFile(PCR_JSON_FILE, "utf-8");
        const data: OptionChainSummary[] = JSON.parse(raw);

        const divergenceData = await generatePCRDivergence(data);

        const rows = divergenceData
            .map(
                (stock) => `
            <tr>
                <td class="symbol">${escapeHtml(stock.symbol)}${stock.highVolume ? "*" : ""}</td>
                <td>
                    <span class="badge ${stock.type === "BUY"
                        ? "buy"
                        : stock.type === "SELL"
                            ? "sell"
                            : "neutral"
                    }">
                        ${escapeHtml(stock.type || "-")}
                    </span>
                </td>
                <td>${stock.oiPCR.toFixed(3)}</td>
                <td>${stock.volumePCR.toFixed(3)}</td>
                <td>${stock.higherRatio.toFixed(3)}</td>
            </tr>
        `
            )
            .join("");

        const generatedAt = new Date().toLocaleString("en-IN", {
            timeZone: "Asia/Kolkata",
            day: "2-digit",
            month: "short",
            year: "numeric",
            hour: "2-digit",
            minute: "2-digit",
            hour12: true,
        });

        const html = `<section class="page" id="stock-pcr-divergence">

    <div class="page-heading">
        <div>
            <h1>Stock PCR Divergence Analysis</h1>
        </div>
    </div>

    <div class="card">
        <p>
        Identifies stocks where Open Interest PCR and Volume PCR show a significant difference, highlighting the highest PCR divergence (${MIN_RATIO}x or above).
        </p>

        <p>Generated: ${generatedAt}</p>
    </div>

    <br/>

    <div class="card table-wrap">
        <table>
            <thead>
                <tr>
                    <th>Stock Name</th>
                    <th>Type</th>
                    <th>OI PCR</th>
                    <th>Volume PCR</th>
                    <th>Ratio</th>
                </tr>
            </thead>

            <tbody>
                ${rows ||
            '<tr><td colspan="5" class="empty">No PCR divergence data available</td></tr>'
            }
            </tbody>
        </table>
    </div>

</section>
`;

        const saved = await safeWriteFile(PCR_DIVERGENCE_HTML_FILE, html);

        if (saved) {
            console.log("Stock PCR divergence HTML generated:", PCR_DIVERGENCE_HTML_FILE);
        }
    } catch (error) {
        console.error("Stock PCR divergence HTML generation failed:", error);
    }
}