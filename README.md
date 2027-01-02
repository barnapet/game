# JA2 2.5D Taktikai Prototípus (`v0.0.8`)

Build-rendszer és külső függőségek nélküli, natív ES modulokra bontott, *Jagged Alliance 2* ihletésű 2.5D taktikai harci motor és böngészős prototípus.

## Mappastruktúra

```text
├── index.html                  # HTML váz, reszponzív CSS, képernyős hibasáv
├── src/
│   ├── config.js               # Fegyverek, gránátok, 2.5D magasságok, megszakítási konstansok
│   ├── engine/                 # Teljesen DOM-független harci motor
│   │   ├── ballistics.js       # 2.5D raycast, CTH × CTGT, sebzés, visszarúgás
│   │   ├── visibility.js       # 8-irányú látókúp, FoW, Ghost, hang, füst
│   │   ├── grenades.js         # Parabolikus 3D dobás, fal-visszapattanás, robbanás
│   │   ├── interrupts.js       # JA2 Interrupt Duel, tartalékolt AP, Őrszem és füst-ellenszer
│   │   ├── game.js             # Állapot, A*, akciók, körváltás, ellenséges MI
│   │   └── selftest.js         # 28 pontos automatikus önteszt (CLI + UI közös)
│   ├── ui/
│   │   ├── audio.js            # Web Audio szintetizátor (lövés, füst, megszakítás-riadó)
│   │   ├── renderer.js         # Harctér Canvas, Őrszem-látókúp, 2.5D oldalnézeti keresztmetszet
│   │   └── controller.js       # HUD, billentyűk, Őrszem-veszély előnézet, mobil megerősítés
│   └── main.js                 # Belépési pont
├── tests/
│   └── engine.test.js          # Node.js CLI tesztfuttató (`npm test`)
├── docs/
│   └── RULES.md                # Kivonatolt JA2-szabálykönyv (v0.0.8)
├── AGENTS.md                   # Projekt szabályok és ellenőrzési kapu kódoló ágenseknek
└── .github/workflows/test.yml  # GitHub Actions automatikus CI teszt
```

## Futtatás helyben

Mivel natív ES modulokat (`type="module"`) használ, helyi webkiszolgálóról nyisd meg (ne közvetlenül `file://`-ről):

```bash
# 1. Headless 28/28 önteszt futtatása
node tests/engine.test.js
# vagy:
npm test

# 2. Helyi webszerver indítása
python3 -m http.server 8000
# Nyisd meg böngészőben: http://localhost:8000
```

## Mobilos tesztelés GitHub Pages-en

1. Töltsd fel a repó gyökerébe a kicsomagolt fájlokat (`index.html`, `src/`, `tests/`, `docs/`, `.github/`, `package.json`, `README.md`).
2. A GitHub repó **Settings → Pages** menüjében állítsd be:
   - **Source:** `Deploy from a branch`
   - **Branch:** `main` / `/ (root)` → **Save**
3. Kb. 1 perc múlva kapsz egy állandó `https://<felhasznaloneved>.github.io/<repo-neve>/` linket, amelyről telefonon és gépen is azonnal játszható az aktuális verzió, miközben az **Actions** fülön minden pushnál automatikusan lefut a `28/28` önteszt.
