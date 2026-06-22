/**
 * MoldQuote AI — Quote Engine.
 *
 * THIS IS THE FILE YOU IMPLEMENT.
 *
 * Every function below currently throws. Replace the bodies so that the engine
 * reproduces the behavior described in SPEC.md. Keep the signatures exactly as
 * written — the grader calls these by name.
 *
 * Hard rules (see SPEC.md §"Engineering rules"):
 *   - Pure functions only. No I/O, no randomness, no Date.now(), no network, no LLM calls.
 *   - Compute in full floating point. Do NOT round intermediate values.
 *     Rounding to cents is a DISPLAY concern only (see the UI), never inside the engine.
 *   - `unit_cost` and `unit_price` are returned at full precision; the grader
 *     checks them to 5 decimal places.
 */

import type {
  CostInputs,
  CostStack,
  MarkupTier,
  LadderLine,
  LengthUnit,
  ToolingParams,
  ToolingResult,
  ConfidenceFactors,
  ConfidenceResult,
} from "./types";

const GRAMS_PER_LB = 454;
const SECONDS_PER_HOUR = 3600;

function fail(code: string, message: string): never {
  throw new Error(`${code}: ${message}`);
}

function isPositiveInteger(value: number): boolean {
  return Number.isInteger(value) && value > 0;
}

/** Shot weight in grams for one cycle. */
export function shotWeight(cav: number, part_g: number, runner_g: number): number {
  return cav * part_g + runner_g;
}

/**
 * Convert a CAD solid volume to a part weight in grams.
 * `units` is the CAD file's length unit — NEVER assume millimeters.
 * density is g/cm^3.
 */
export function weightFromVolume(volume: number, units: LengthUnit, density_g_cm3: number): number {
  let volumeCm3 = volume;
  if (units === "inch") {
    volumeCm3 = volume * 16.387064;
  } else if (units === "mm") {
    volumeCm3 = volume / 1000;
  }
  return volumeCm3 * density_g_cm3;
}

function materialCost(inputs: CostInputs, shot_g: number): number {
  const resinTotal = inputs.resin_lb + inputs.color_lb * (inputs.color_pct / 100);
  return (shot_g / inputs.cav / GRAMS_PER_LB) * resinTotal;
}

function insertCost(inputs: CostInputs, order_qty: number): number {
  return inputs.insert_price === 0
    ? 0
    : inputs.insert_price + inputs.insert_freight / (order_qty * inputs.inserts_per_part);
}

function outsideCost(inputs: CostInputs): number {
  if (inputs.outside_min_qty === 0) return 0;
  return inputs.outside_cost + inputs.outside_freight / inputs.outside_min_qty;
}

/** The itemized per-part cost stack for one order quantity. */
export function costStack(inputs: CostInputs, order_qty: number): CostStack {
  const shot_g = inputs.cav === 0 ? 0 : shotWeight(inputs.cav, inputs.part_g, inputs.runner_g);
  const parts_per_hour = inputs.cav === 0 ? 0 : (SECONDS_PER_HOUR / inputs.cycle_s) * inputs.cav;
  const material = inputs.cav === 0 ? 0 : materialCost(inputs, shot_g);
  const purge = (inputs.purge_lbs * inputs.resin_lb) / order_qty;
  const molding = inputs.cav === 0 ? 0 : inputs.machine_rate / parts_per_hour;
  const setup = (inputs.setup_hours * inputs.setup_rate) / order_qty;
  const insert = insertCost(inputs, order_qty);
  const secondary = inputs.secondary_rate === 0 || inputs.secondary_pph === 0
    ? 0
    : inputs.secondary_rate / inputs.secondary_pph;
  const outside = outsideCost(inputs);

  return {
    material,
    purge,
    molding,
    setup,
    insert,
    secondary,
    outside,
    parts_per_hour,
    shot_g,
    total: material + purge + molding + setup + insert + secondary + outside,
  };
}

/** Apply scrap allowance and markup to a per-part total cost, returning the sell price/part. */
export function sellPrice(total: number, scrap_pct: number, markup_pct: number): number {
  return total * (1 + scrap_pct / 100) * (1 + markup_pct / 100);
}

/** Resolve the markup percent for a given order quantity from the tier table. */
export function resolveMarkupTier(order_qty: number, tiers: MarkupTier[]): number {
  for (const tier of tiers) {
    if (tier.max_qty === null) return tier.markup_pct;
    if (order_qty <= tier.max_qty) return tier.markup_pct;
  }
  return tiers.length > 0 ? tiers[tiers.length - 1].markup_pct : 0;
}

/**
 * Build the full volume-break price ladder.
 * For each order_qty: compute the cost stack, resolve the markup tier, compute the
 * sell price, and (if tooling is folded in) amortize tooling across that quantity.
 */
export function priceLadder(
  inputs: CostInputs,
  order_qtys: number[],
  tiers: MarkupTier[],
  tooling_cost: number,
  tooling_separate: boolean,
): LadderLine[] {
  const lines: LadderLine[] = [];
  for (const qty of order_qtys) {
    const stack = costStack(inputs, qty);
    const markup_pct = resolveMarkupTier(qty, tiers);
    const unit_price = sellPrice(stack.total, inputs.scrap_pct, markup_pct);
    lines.push({
      order_qty: qty,
      unit_cost: stack.total,
      markup_pct,
      unit_price: tooling_separate ? unit_price : unit_price + tooling_cost / qty,
    });
  }
  return lines;
}

/** Parametric tooling estimate. Returns a point estimate plus a low/high range. */
export function toolingEstimate(params: ToolingParams): ToolingResult {
  const baseByClass: Record<ToolingParams["tooling_class"], number> = {
    "101": 40000,
    "102": 28000,
    "103": 15000,
    "104": 8000,
    "105": 5000,
  };

  const base = baseByClass[params.tooling_class];
  const perCavityAdder = 0.35 * base * (params.cavities - 1);
  const point =
    (base + perCavityAdder) *
    params.size_factor *
    params.complexity_factor *
    params.finish_material_factor +
    params.runner_adder;

  return {
    low: point * 0.85,
    point,
    high: point * 1.15,
  };
}

/** Deterministic 0..100 confidence score with traffic-light band. */
export function confidenceScore(factors: ConfidenceFactors): ConfidenceResult {
  const score =
    (factors.material_matched ? 15 : 0) +
    (factors.weight_from_cad ? 15 : 0) +
    (factors.tonnage_within_capacity ? 15 : 0) +
    (factors.cavitation_confirmed ? 10 : 0) +
    (factors.cycle_from_cad ? 10 : 0) +
    (factors.tooling_from_quote ? 15 : 0) +
    (factors.qty_present_sane ? 10 : 0) +
    (factors.tolerances_readable ? 10 : 0);

  return {
    score,
    band: score >= 80 ? "green" : score >= 60 ? "amber" : "red",
  };
}

/**
 * Validate confirmed inputs before the engine runs.
 * Throw an Error whose message STARTS WITH one of these codes (followed by ": ..."):
 *   CAV_INVALID, PART_WEIGHT_INVALID, CYCLE_INVALID, QTY_INVALID, RUNNER_INVALID, SCRAP_INVALID
 * Return void if everything is valid.
 */
export function validateQuoteInput(inputs: CostInputs, order_qtys: number[]): void {
  if (!isPositiveInteger(inputs.cav)) fail("CAV_INVALID", "cav must be an integer greater than 0");
  if (inputs.part_g <= 0) {
    fail("PART_WEIGHT_INVALID", "part_g must be greater than 0");
  }
  if (inputs.cycle_s <= 0) {
    fail("CYCLE_INVALID", "cycle_s must be greater than 0");
  }
  if (inputs.runner_g < 0) {
    fail("RUNNER_INVALID", "runner_g must be at least 0");
  }
  if (inputs.scrap_pct < 0) {
    fail("SCRAP_INVALID", "scrap_pct must be at least 0");
  }
  if (order_qtys.length === 0 || order_qtys.some((qty) => !isPositiveInteger(qty))) {
    fail("QTY_INVALID", "order_qtys must contain positive integers");
  }
}
