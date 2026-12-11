// cd web && npx tsx ../backend/scripts/export_kb.mts > ../backend/src/mulehunter/rag/kb.json
import { KB } from "../../web/shared/kb";
console.log(JSON.stringify(KB, null, 1));
