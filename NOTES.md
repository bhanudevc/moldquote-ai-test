# Notes

I reverse-engineered the engine from `SPEC.md` plus the worked examples and tried to keep the math as literal as possible.

What I assumed or recovered:
- Scrap is applied as a cost uplift before markup, not as a margin.
- Markup is multiplicative on top of cost, and the tier match is inclusive on `max_qty`.
- Colorant is folded into material cost by adding `color_lb * (color_pct / 100)` to the resin price before converting to per-part cost.
- `inserts_per_part` is assumed > 0 whenever `insert_price > 0`. The SPEC doesn't define behavior for `insert_price > 0`, `inserts_per_part = 0`, so no guard is provided — the API/validator layer should reject that combination upstream
- One-time items like purge, setup, insert freight, and outside freight amortize across the run using the denominators implied by the examples.
- Tooling stays separate by default and only folds into unit price when that option is turned off.

One thing I noticed in the UI:
- Example C cannot be entered end-to-end from the current form because the inputs for inserts, secondary ops, and outside ops are missing from the UI. The engine handles them, but the page only exposes the anchor fields.
