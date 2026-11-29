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



export function normalize(value: number, min: number, max: number): number {
  if (max === min) return 1;
  return (value - min) / (max - min);
}

export function logNormalize(value: number, min: number, max: number): number {
  const logMin = Math.log(min + 1);
  const logMax = Math.log(max + 1);
  const logValue = Math.log(value + 1);

  if (logMax === logMin) return 1;

  return (logValue - logMin) / (logMax - logMin);
}

export function getWithScoredStocks(
  stocks: StockItem[]
): StockItemWithScore[] {

  if (stocks.length === 0) return [];

  const minAvgOI = Math.min(...stocks.map(s => Number(s.avgInOI)));
  const maxAvgOI = Math.max(...stocks.map(s => Number(s.avgInOI)));

  const minLatest = Math.min(...stocks.map(s => Number(s.latest)));
  const maxLatest = Math.max(...stocks.map(s => Number(s.latest)));

  const normalize = (value: number, min: number, max: number) => {
      if (max === min) return 1;
      return (value - min) / (max - min);
  };

  const logNormalize = (value: number, min: number, max: number) => {
      const logMin = Math.log(min + 1);
      const logMax = Math.log(max + 1);
      const logValue = Math.log(value + 1);

      if (logMax === logMin) return 1;

      return (logValue - logMin) / (logMax - logMin);
  };

  const scoredStocks = stocks.map(stock => {

      // Make avgInOI more dominant
      const avgScore = Math.pow(
          normalize(Number(stock.avgInOI), minAvgOI, maxAvgOI),
          2
      );

      const latestScore = logNormalize(
        Number(stock.latest),
          minLatest,
          maxLatest
      );

      const score =
          (
              avgScore * 0.60 +
              latestScore * 0.40
          ) * 100;

      return {
          ...stock,
          score: Number(score.toFixed(2))
      };
  });

  return scoredStocks.sort((a, b) => b.score - a.score);
}