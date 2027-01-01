# JA2 2.5D Taktikai Motor — Specifikáció (v0.0.8)

Ez a dokumentum a *Jagged Alliance 2 Stracciatella* forráskódjából átvett, letisztult mechanikai szabályokat rögzíti, hogy a későbbi fejlesztésekhez ne kelljen újra nagy C++ fájlokat elemezni.

## 1. 2.5D Ballisztika és Fedezék (`src/engine/ballistics.js`)
- **Kétlépcsős találat (`CTH × CTGT`):** A célzási pontosság (`CTH`, 1–95%) és a fizikai átjutási esély (`CTGT`, 0–100%) külön réteg.
- **Alacsony fedezék kétzónás modellje:**
  - `z < 0.72`: kemény blokk (`CTGT = 0%`) — védi a fedezék mögött fekvő célpontot és az álló célpont lábát.
  - `0.72 ≤ z < 1.05`: részleges súrolási sáv (`CTGT = 38%`) — a guggoló célpont törzse részben védett.
  - `z ≥ 1.05`: tiszta átlövés (`CTGT = 100%`) — a guggoló fej és álló törzs/fej tisztán lőhető.
  - `CLOSE_TO_FIRER`: a lövőhöz 1,25 mezőn belül lévő alacsony fedezék nem blokkolja az állva/guggolva kilövő katonát (`firingZ ≥ 1.05`).
- **Magas fal (`z = 3.20`):** minden lövést és 2D robbanási vonalat teljesen blokkol.
- **Távolsággörbe (`NORMAL_RANGE = 9`):** 9 mező alatt `+3%/mező`, fölötte `-3%/mező`, a fegyver max. hatótávján túl a `CTH` feleződik.
- **Testrész-módosítók:** Fej `-3%/mező` (`1.5×` sebzés), Láb `-1%/mező` (`0.5×` sebzés + álló célpont földre vitele `≥10` sebzésnél), Törzs `0%`.
- **Extra célzás és sorozat:** Egyes lövésnél 0–4 extra AP (`+10%/AP`). Sorozatnál extra célzás tiltva, visszarúgás lövésenként `burstPenalty`, `AUTO` képesség felezi.

## 2. Látómező, Fog of War és Forgás (`src/engine/visibility.js`)
- **8 irányú látókúp:** Előre `14m`, 45° `12m`, Oldalra `8m`, Hátra-oldal `5m`, Hátra `3m`.
- **Forgás AP-költsége:** Állva és guggolva `1 AP`, fekve `5 AP` (felguggol 2 + fordul 1 + visszafekszik 2).
- **Csapat-szintű FoW és Ghost:** Ha egy látott ellenség kikerül a csapat látómezejéből, az utolsó ismert pozícióján `?` Ghost marker marad.
- **Hangjelzések:** Nem látott ellenséges lövés/robbanás hallótávon belül hangmarkert hagy.

## 3. Általános Gránátmotor és Füst (`src/engine/grenades.js`, `visibility.js`)
- **Parabolikus 3D röppálya:** Alacsony fedezék fölött átível, magas falról (`3.20`) visszapattan a fal előtti nyitott mezőre.
- **Robbanás-terjedés:** Távolsági sebzésesés (`ReduceDamageAmount`) + szigorú 2D fal-árnyékolás (`has2DWallLOS`).
- **M18 Füstgránát életciklus (4 kör):** 1. kör `R=1` (sűrű) → 2. kör `R=2` (sűrű) → 3–4. kör `R=2` (oszló) → 5. körben eltűnik.
- **Füst hatása a látásra:** Alacsony fedezéken átkúszik (`-1` hatótáv), magas fal megállítja. 1 füstmező `-20% CTH`, `≥2` füstmező teljes LOS/Őrszem blokk (fizikai `CTGT` változatlan), füstben állva a látótáv max. `2m`.

## 4. Megszakítás (Interrupt Duel) és Őrszem (`src/engine/interrupts.js`)
- **Feltételek:** A figyelőnek élőnek kell lennie, lőszerrel és elegendő tartalékolt AP-val (`ap ≥ weapon.apCost + turnAP`), legfeljebb `90°`-os látószektorban (`sector ≤ 2`, háttal nem szakíthat meg), és tiszta látóvonallal (`canUnitSeeUnit === true`).
- **Párbajpont-képlet (`calcInterruptDuel`):**
  - **Figyelő:** `AP × 4 + floor(Ügyesség / 4) + szektorBónusz (0°: +12, 45°: +6, 90°: -8) + aktívŐrszem (+15, ha szektor ≤ 1) + közelség (max 12 - dist) - 1Füst (-18) - elnyomás × 4`
  - **Mozgó:** `AP × 4 + floor(Ügyesség / 4) + testhelyzetBónusz (állva: 0, guggolva: +4, fekve: +8) - elnyomás × 4`
  - Akkor sül el a reakciólövés, ha `watcherPts > moverPts`. Több figyelő esetén a legnagyobb párbaj-előny lő először.
- **Aktív Őrszem (`O` gomb):** Felkészülés `2 AP`, bekapcsolásához maradnia kell legalább `weapon.apCost` tartalék AP-nak. Az elülső 90°-os kúpban (`sector ≤ 1`) **`+15` megszakítási pontot** és **`+10% CTH`** felkészült célzási bónuszt ad. Reakciólövés után aktív marad, ha maradt elég AP és lőszer újabb lövésre.
- **Mozgás megállítása és körváltás:** Sikeres megszakításnál a reakciólövés azonnal megállítja a mozgó egységet azon a mezőn. Az ellenségek körük végén megőrzik tartalék AP-jukat és Őrszemüket a játékos körére; az AP-juk saját körük elején töltődik vissza.
- **Füst és elnyomás ellenszere:** `1` füstmező `-18` megszakítási pontot von le (és `-20% CTH`), `≥2` füstmező teljesen blokkolja a látóvonalat és a reakciólövést; az elnyomás (`suppression`) szintenként `-4` ponttal csökkenti a figyelő reakcióját.
