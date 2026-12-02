// A rough weekly tax ESTIMATE from the settings' brackets. Never the real figure — Xero works that out. Pure.
import { round2 } from "./dates.js";
export function taxEstimate(weeklyBeforeTax, s) {
  let left = Math.max(0, weeklyBeforeTax), prev = 0, tax = 0;
  for (const [upTo, rate] of s.taxBrackets) { const band = Math.min(left, upTo - prev); tax += band * rate; left -= band; prev = upTo; if (left <= 0) break; }
  return round2(tax);
}
