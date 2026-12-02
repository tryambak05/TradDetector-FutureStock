
import axios from "axios";

interface OptionChainSummary {
    symbol: string;
    expiry: string;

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

const NSE_BASE_URL = "https://www.nseindia.in";

async function getOptionChainSummary(
    symbol: string,
    expiry: string
): Promise<OptionChainSummary | null> {

    try {
        const response = await axios.get(
            `${NSE_BASE_URL}/api/option-chain-v3`,
            {
                params: {
                    type: "Equity",
                    symbol: symbol.toUpperCase(),
                    expiry
                },
                headers: {
                    "User-Agent": "Mozilla/5.0",
                    "Accept": "application/json, text/plain, */*",
                    "Referer": "https://www.nseindia.in/option-chain",
                    "Origin": NSE_BASE_URL
                },
                timeout: 15000
            }
        );

        const data = response.data;
        const records = data.filtered ?? data.records ?? data;

        const ceOI = Number(records.CE?.totOI ?? 0);
        const ceVol = Number(records.CE?.totVol ?? 0);

        const peOI = Number(records.PE?.totOI ?? 0);
        const peVol = Number(records.PE?.totVol ?? 0);

        return {
            symbol: symbol.toUpperCase(),
            expiry,

            CE: {
                totOI: ceOI,
                totVol: ceVol
            },

            PE: {
                totOI: peOI,
                totVol: peVol
            },

            oiPCR: ceOI > 0
                ? Number((peOI / ceOI).toFixed(3))
                : 0,

            volumePCR: ceVol > 0
                ? Number((peVol / ceVol).toFixed(3))
                : 0
        };

    } catch (error: any) {
        console.error(
            `Option chain error for ${symbol}:`,
            error.response?.status || error.message
        );

        return null;
    }
}

async function main() {

    const symbols = [
        "APARINDS",
    "KEI",
    "ABB",
    "LODHA",
    "FORCEMOT",
    "ASHOKLEY",
    "PGEL",
    "BOSCHLTD",
    "DIVISLAB",
    "ADANIPORTS",
    "HYUNDAI",
    "TVSMOTOR",
    "ADANIENSOL",
    "TRENT",
    "CUB",
    "HINDALCO",
    "HAVELLS",
    "IDEA",
    "DIXON",
    "GLENMARK",
    "SAIL",
    "CUMMINSIND",
    "NYKAA",
    "PHOENIXLTD",
    "ADANIGREEN",
    "360ONE",
    "APLAPOLLO"
    ];

    const expiry = "29-Dec-2026";

    const results: OptionChainSummary[] = [];

    for (const symbol of symbols) {

        const result = await getOptionChainSummary(
            symbol,
            expiry
        );

        if (result) {
            results.push(result);
        }

        // Delay between NSE requests
        await new Promise(resolve => setTimeout(resolve, 1000));
    }

    // Sort by OI PCR - Highest to Lowest
    const sortedResults = results.sort(
        (a, b) => b.oiPCR - a.oiPCR
    );

    console.log(JSON.stringify(sortedResults, null, 2));
}

main();
