import fs from "fs";
import path from "path";
import { Data } from "./models/ltp.model";

const PCR_JSON_FILE =
  "/root/KingdomServices/Projects/TradDetector-FutureStock/output/pcr.json";

const OUTPUT_HTML = "/var/www/html/tradingcopilot/pages/stockpcrratio.html";
const PCR_HTML_FILE = OUTPUT_HTML;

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

export async function generateStockPCRRatio(): Promise<void> {
  try {
    if (!fs.existsSync(PCR_JSON_FILE)) {
      console.error("PCR JSON file not found:", PCR_JSON_FILE);
      return;
    }

    const data: OptionChainSummary[] = JSON.parse(
      fs.readFileSync(PCR_JSON_FILE, "utf-8")
    );

    const sortedData = data.sort((a, b) => b.oiPCR - a.oiPCR);

    const rows = sortedData
      .map(
        (stock) => `
            <tr>
                <td class="symbol">${escapeHtml(stock.symbol)}</td>
                <td>
                    <span class="badge ${
                      stock.type === "BUY"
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
            </tr>
        `
      )
      .join("");

    const html = `<section class="page" id="index-performance">

            <div class="page-heading">
                <div>
                    <h1>Stock PCR (Put-Call Ratio) Analysis</h1>
                </div>
                
            </div>

            <div class="card">
                <p>
  Analyze individual stocks using the Put-Call Ratio (PCR), calculated by comparing Put Option Open Interest (PE OI) against Call Option Open Interest (CE OI).
</p>

                <p>Generated: ${new Date().toLocaleString("en-IN", {
                  timeZone: "Asia/Kolkata",
                  day: "2-digit",
                  month: "short",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                  hour12: true,
                })}</p>
            </div>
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
                </tr>
            </thead>

            <tbody>
                ${
                  rows ||
                  '<tr><td colspan="4" class="empty">No PCR data available</td></tr>'
                }
            </tbody>
        </table>
        </section>
        </dev>
  `;

    fs.writeFileSync(PCR_HTML_FILE, html, "utf-8");

    console.log("Stock PCR HTML generated:", PCR_HTML_FILE);
  } catch (error) {
    console.error("Stock PCR HTML generation failed:", error);
  }
}
