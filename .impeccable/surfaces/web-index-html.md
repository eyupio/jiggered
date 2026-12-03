---
version: 1
slug: "web-index-html"
primary_target: "web/index.html"
related_targets: []
---

# Dashboard tab

Scope: a new Dashboard tab in the signed-in app, first in the tab row and the default view. Today stays unchanged and keeps all logging. Mode: Operate.

Audience and job: a person pacing chronic fatigue, usually on a phone, often on a heavy day. They open the app to learn what today allows, what is coming, and what their own record shows, then go to the right tab to act.

Constraints: all analysis runs in the browser (records are opaque to the server). Never imply a cause or give medical advice. Gaps are gaps, never zero. An insight needs enough days before it shows. No gamification.

## Direction contract

THESIS: The Dashboard answers three plain questions in a fixed order, each with one figure, one sentence and one next step. It refuses the tile-grid dashboard of equal stat cards and charts.

OWN-WORLD: Jiggered's established world: paper and surface grounds, Deep Sage accent, Bricolage Grotesque figures, Atkinson Hyperlegible body, Green/Amber/Red only with their words. Answer cards are bordered surface panels with a large tabular figure; the record answer carries a 12-week day grid in Check-in colours.

STORY: The person sees what they have today and whether the plan fits, sees the free points ahead, and sees one honest pattern from their record that they can filter. They act through Plan, History or Episode, and tell the app which insights are useful.

FIRST VIEWPORT: Phone: header and tab row, date heading, then card one (today's Remaining, Shortfall sentence, step into Plan) and the top of card two. The next step on each card is the primary action.

FORM: Three questions (position 2 on the ordered list), with the day grid and its filters from concept A merged into the third answer. seed:4221ff307b43e51c

Signature interaction: an answer card morphs into its evidence view through shared-element view transitions; on the record card, a filter recolours the grid in a column-by-column wave while the figure counts to its new value.

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Unresolved

- Insights in History (ready-made visuals, saved reports, Useful / Not for me feedback) are planned as later phases.
