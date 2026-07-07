import { StockItem } from "../types/stock-items.type";
import { calculateMean, calculateStdDev, calculateZScore } from "../utils/stats";

export function getScoredStocks(stocks: StockItem[]): StockItem[] {
  const avgList = stocks.map(s => Number(s.avgInOI));
  const rankList = stocks.map(s => Number(s.rankChangePct));
  const changeList = stocks.map(s => Number(s.changePct));

  const mean_avg = calculateMean(avgList);
  const mean_rank = calculateMean(rankList);
  const mean_change = calculateMean(changeList);

  const std_avg = calculateStdDev(avgList, mean_avg);
  const std_rank = calculateStdDev(rankList, mean_rank);
  const std_change = calculateStdDev(changeList, mean_change);

  return stocks
    .map(s => {
      const z_avg = calculateZScore(Number(s.avgInOI), mean_avg, std_avg);

      // invert rank (lower is better)
      const z_rank = -1 * calculateZScore(Number(s.rankChangePct), mean_rank, std_rank);

      const z_change = calculateZScore(Number(s.changePct), mean_change, std_change);

      const score = (0.4 * z_avg) + (0.3 * z_rank) + (0.3 * z_change);

      return { ...s, score: Number(score.toFixed(2)) };
    })
    .sort((a, b) => (b.score! - a.score!));
}

export type StockItemWithScore = StockItem & { score: number };

export function getWithScoredStocks(stocks: StockItem[]): StockItemWithScore[] {

  // ✅ only rank + latest
  const rankList = stocks.map(s => Number(s.rankChangePct));
  const changeList = stocks.map(s => Number(s.latest));

  const mean_rank = calculateMean(rankList);
  const mean_change = calculateMean(changeList);

  const std_rank = calculateStdDev(rankList, mean_rank);
  const std_change = calculateStdDev(changeList, mean_change);

  return stocks
    .map((s): StockItemWithScore => {

      // ✅ lower rank is better → invert
      const z_rank = -1 * calculateZScore(Number(s.rankChangePct), mean_rank, std_rank);

      // ✅ higher latest is better
      const z_change = calculateZScore(Number(s.changePct), mean_change, std_change);

      // ✅ rank priority 60%
      const score = (0.6 * z_rank) + (0.4 * z_change);

      return { ...s, score: Number(score.toFixed(2)) };
    })
    .sort((a, b) => {
      // 🔥 STRICT RULE (this is key)

      // 1. lowest rankChangePct first
      const rankDiff = Number(a.rankChangePct) - Number(b.rankChangePct);
      if (rankDiff !== 0) return rankDiff;

      // 2. highest latest (changePct)
      const changeDiff = Number(b.latest) - Number(a.latest);
      if (changeDiff !== 0) return changeDiff;

      // 3. fallback → score
      return b.score - a.score;
    });
}