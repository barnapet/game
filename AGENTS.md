# Project Rules for Coding Agents

## Architecture & Constraints
- **Zero dependencies, no build step:** Vanilla JavaScript using native ES modules (`"type": "module"`). Do NOT introduce npm packages, lockfiles, bundlers, TypeScript, or frameworks.
- **Strict Engine/UI separation:** Everything inside `src/engine/` and `src/config.js` MUST stay 100% DOM-free and browser-independent so it runs headless in Node.js 20.
- **Language:** Keep code identifiers and comments clean, while all UI labels, combat log messages, `docs/RULES.md` entries, and self-test titles MUST be in Hungarian.
- **Single source of truth for rules:** Read `docs/RULES.md` before changing mechanics, and update it whenever mechanics change.

## Verification Gate (Mandatory)
- Every new gameplay mechanic must include deterministic unit tests in `src/engine/selftest.js`.
- Always run `npm test` (`node tests/engine.test.js`) and `node --check` on all modified `.js` files before finishing. Never commit or open a PR with failing tests.
- Keep `VERSION` in `src/config.js`, `package.json`, and `index.html` in sync on version bumps.
