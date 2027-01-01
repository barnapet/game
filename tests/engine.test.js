// ============================================================================
// tests/engine.test.js — Headless Node.js tesztfuttató (CI & helyi ellenőrzés)
// Futtatás: node tests/engine.test.js  vagy  npm test
// ============================================================================

import { runAllTests } from '../src/engine/selftest.js';

const { passed, total, allPassed, results } = runAllTests();

console.log(`\n=== JA2 2.5D Taktikai Motor Önteszt (${passed}/${total}) ===\n`);
for (const r of results) {
  const icon = r.pass ? '✔' : '✖';
  console.log(`${icon} ${String(r.num).padStart(2, ' ')}. ${r.name}  [${r.detail}]`);
}
console.log('');

if (!allPassed) {
  console.error(`HIBA: ${total - passed} teszt elbukott!`);
  process.exit(1);
}

console.log(`SIKER: Mind a ${total}/${total} teszt átment (PASS).`);
