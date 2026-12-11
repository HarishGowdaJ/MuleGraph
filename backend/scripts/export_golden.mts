// Run: cd web && npx tsx ../backend/scripts/export_golden.mts > ../backend/tests/fixtures/golden.json
import { generateDataset, toCsv } from "../../web/shared/generator";
import { validateCsv } from "../../web/shared/validator";
import { buildIndex } from "../../web/shared/graphQuery";
import { computeFeatures, FEATURE_NAMES } from "../../web/shared/features";
import { DEFAULT_RULES, scoreAll } from "../../web/shared/rules";
const g = generateDataset({ seed: 42, accounts: 600, days: 10 });
const csv = toCsv(g.rows); const { clean } = validateCsv(csv);
const ix = buildIndex(clean); const ft = computeFeatures(ix, ix.t1); const sc = scoreAll(ft, DEFAULT_RULES);
const cut = ix.ms[Math.floor(ix.ms.length * 0.6)]; const ft2 = computeFeatures(ix, cut);
const { createHash } = await import("node:crypto");
console.log(JSON.stringify({ sha: createHash("sha256").update(csv).digest("hex"), rows: g.rows.length, names: FEATURE_NAMES, ids: ft.ids, feat: Array.from(ft.data), cut, ids2: ft2.ids.length, feat2: Array.from(ft2.data), scores: sc.map((s) => [s.score, s.rule, s.hard]) }));
