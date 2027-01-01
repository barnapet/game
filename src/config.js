// ============================================================================
// src/config.js — Játék-konstansok, fegyverek, gránátok, alap pálya és egységek
// ============================================================================

export const VERSION = 'v0.0.8';

export const MAP_W = 18;
export const MAP_H = 12;

export const TILE = {
  EMPTY: 0,
  LOW_COVER: 1,   // Homokzsák / láda (tömör alja + részleges felső zóna)
  HIGH_WALL: 2,   // Magas téglafal / konténer
};

// 2.5D magassági konstansok (méter-arányos világ-egység)
export const COVER_Z = {
  LOW_SOLID: 0.72,       // Ez alatt 100%-ban blokkolja a lövedéket (fekvő + álló láb)
  LOW_GRAZE_TOP: 1.05,   // 0.72..1.05 között részleges találati/átjutási sáv (guggoló törzs)
  LOW_GRAZE_CTGT: 0.38,  // Részleges átjutási szorzó (38%)
  HIGH_WALL: 3.20,       // Magas fal teteje (lövés + gránát ellen is)
};

export const STANCES = {
  stand: {
    id: 'stand',
    label: 'Állva',
    moveAP: 2,
    losZ: 1.65,
    firingZ: 1.45,
    headZ: 1.65,
    torsoZ: 1.15,
    legsZ: 0.40,
    turnAP: 1,
    targetPenaltyMax: 0,
  },
  crouch: {
    id: 'crouch',
    label: 'Guggolva',
    moveAP: 3,
    losZ: 1.25,
    firingZ: 1.08,
    headZ: 1.25,
    torsoZ: 0.85,
    legsZ: 0.30,
    turnAP: 1,
    targetPenaltyMax: 10,
  },
  prone: {
    id: 'prone',
    label: 'Fekve',
    moveAP: 4,
    losZ: 0.32,
    firingZ: 0.28,
    headZ: 0.30,
    torsoZ: 0.25,
    legsZ: 0.20,
    turnAP: 5, // JA2 Points.cc: felguggol (2) + fordul (1) + visszafekszik (2)
    targetPenaltyMax: 20,
  },
};

export const STANCE_CHANGE_AP = {
  'stand->crouch': 2,
  'crouch->stand': 2,
  'crouch->prone': 2,
  'prone->crouch': 2,
  'stand->prone': 4,
  'prone->stand': 4,
};

// 8 irány óramutató járása szerint (0=É .. 7=ÉNy)
export const DIRS = [
  { dx: 0, dy: -1, name: 'É' },
  { dx: 1, dy: -1, name: 'ÉK' },
  { dx: 1, dy: 0, name: 'K' },
  { dx: 1, dy: 1, name: 'DK' },
  { dx: 0, dy: 1, name: 'D' },
  { dx: -1, dy: 1, name: 'DNy' },
  { dx: -1, dy: 0, name: 'Ny' },
  { dx: -1, dy: -1, name: 'ÉNy' },
];

// JA2 OppList.cc látótávolság-szektorok (relatív iránylépés 0..4)
export const VISION_BY_SECTOR = {
  0: 14, // Előre (STRAIGHT)
  1: 12, // 45° (ANGLE)
  2: 8,  // 90° (SIDE)
  3: 5,  // 135° (SBEHIND)
  4: 3,  // 180° (BEHIND)
};

export const SMOKE_CONFIG = {
  MAX_VISION_INSIDE: 2,     // OppList.cc: füstben állva max. 2 mező látótáv
  ONE_TILE_CTH_PENALTY: 20, // 1 füstmezőn át: -20% CTH
  BLOCK_LOS_TILES: 2,       // >= 2 füstmezőn át: teljes LOS blokk
};

// JA2 OppList.cc CalcInterruptDuelPts alapú megszakítási és Őrszem konstansok (v0.0.8)
export const INTERRUPT_CONFIG = {
  OVERWATCH_SETUP_AP: 2,     // Őrszem felkészülés költsége (a lövés a tartalékolt AP-ból megy)
  OVERWATCH_PTS_BONUS: 15,   // Aktív Őrszem megszakítási bónusz elülső kúpban (szektor <= 1)
  OVERWATCH_CTH_BONUS: 10,   // Aktív Őrszem célzási bónusz (+10% CTH)
  AP_WEIGHT: 4,              // Tartalékolt AP súlya a megszakítási párbajban
  MAX_SECTOR: 2,             // Max. 90°-ig reagálhat (háttal nem szakíthat meg)
  SECTOR_BONUS: {
    0: 12, // Előre (0°)
    1: 6,  // 45°
    2: -8, // Oldalra (90° periféria)
  },
  ONE_SMOKE_PENALTY: 18,     // 1 füstmezőn át: -18 megszakítási pont (>=2 füst teljes LOS-blokk)
  SUPPRESSION_PENALTY: 4,    // Elnyomás szintenként -4 megszakítási pont
  MOVER_STANCE_BONUS: {
    stand: 0,
    crouch: 4,
    prone: 8,
  },
};


export const WEAPONS = {
  M4A1: {
    id: 'M4A1',
    name: 'M4A1 Karabély',
    damage: 28,
    range: 12,
    apCost: 5,
    burstSize: 3,
    burstAP: 3,
    burstPenalty: 8,
    magSize: 12,
    reloadAP: 4,
    volume: 14,
  },
  MP5: {
    id: 'MP5',
    name: 'MP5 Géppisztoly',
    damage: 22,
    range: 9,
    apCost: 4,
    burstSize: 4,
    burstAP: 3,
    burstPenalty: 6,
    magSize: 16,
    reloadAP: 4,
    volume: 11,
  },
  M21: {
    id: 'M21',
    name: 'M21 Mesterlövész',
    damage: 42,
    range: 18,
    apCost: 7,
    burstSize: 0, // Sorozatra nem képes
    burstAP: 0,
    burstPenalty: 0,
    magSize: 6,
    reloadAP: 5,
    volume: 16,
  },
  AK74: {
    id: 'AK74',
    name: 'AK-74 Gépkarabély',
    damage: 29,
    range: 11,
    apCost: 5,
    burstSize: 3,
    burstAP: 3,
    burstPenalty: 9,
    magSize: 12,
    reloadAP: 4,
    volume: 15,
  },
};

export const GRENADES = {
  M67: {
    id: 'M67',
    name: 'M67 Repeszgránát',
    kind: 'frag',
    apCost: 6,
    weight: 4,
    radius: 3,
    damage: 30,
    suppression: 4,
    volume: 20,
  },
  M18: {
    id: 'M18',
    name: 'M18 Füstgránát',
    kind: 'smoke',
    apCost: 5,
    weight: 4,
    initialRadius: 1,
    maxRadius: 2,
    duration: 4,
    damage: 0,
    suppression: 0,
    volume: 8,
  },
};

// 18x12-es alap ipari udvar térkép (0=üres, 1=alacsony fedezék, 2=magas fal)
export const DEFAULT_MAP_STRINGS = [
  '..................',
  '....22......11....',
  '....2.............',
  '..1.......22......',
  '..........2...1...',
  '....11........1...',
  '..............2...',
  '..2.......11..2...',
  '..2...............',
  '......11..........',
  '............22....',
  '..................',
];

export function parseMapStrings(rows = DEFAULT_MAP_STRINGS) {
  return rows.map((row) =>
    row.split('').map((ch) => (ch === '2' ? TILE.HIGH_WALL : ch === '1' ? TILE.LOW_COVER : TILE.EMPTY))
  );
}

export function createEmptyMap(w = MAP_W, h = MAP_H) {
  return Array.from({ length: h }, () => Array(w).fill(TILE.EMPTY));
}

export const INITIAL_UNITS = [
  {
    id: 'p1',
    name: 'Kobra',
    role: 'Rohamlövész',
    team: 'player',
    x: 2,
    y: 4,
    dir: 2, // K
    stance: 'stand',
    hp: 100,
    maxHp: 100,
    ap: 14,
    maxAp: 14,
    marksmanship: 80,
    dexterity: 78,
    strength: 75,
    weaponId: 'M4A1',
    traits: [],
    grenades: { M67: 2, M18: 2 },
  },
  {
    id: 'p2',
    name: 'Szikla',
    role: 'Auto-fegyver',
    team: 'player',
    x: 2,
    y: 6,
    dir: 2,
    stance: 'crouch',
    hp: 100,
    maxHp: 100,
    ap: 14,
    maxAp: 14,
    marksmanship: 76,
    dexterity: 74,
    strength: 82,
    weaponId: 'MP5',
    traits: ['AUTO'],
    grenades: { M67: 1, M18: 2 },
  },
  {
    id: 'p3',
    name: 'Sólyom',
    role: 'Mesterlövész',
    team: 'player',
    x: 1,
    y: 9,
    dir: 1, // ÉK
    stance: 'crouch',
    hp: 90,
    maxHp: 90,
    ap: 13,
    maxAp: 13,
    marksmanship: 88,
    dexterity: 82,
    strength: 68,
    weaponId: 'M21',
    traits: [],
    grenades: { M67: 1, M18: 1 },
  },
  {
    id: 'e1',
    name: 'Őr Alfa',
    role: 'Lövész',
    team: 'enemy',
    x: 14,
    y: 3,
    dir: 6, // Ny
    stance: 'crouch',
    hp: 85,
    maxHp: 85,
    ap: 12,
    maxAp: 12,
    marksmanship: 68,
    dexterity: 68,
    strength: 70,
    weaponId: 'AK74',
    traits: [],
    grenades: { M67: 1, M18: 0 },
  },
  {
    id: 'e2',
    name: 'Őr Béta',
    role: 'Roham',
    team: 'enemy',
    x: 13,
    y: 6,
    dir: 6,
    stance: 'stand',
    hp: 90,
    maxHp: 90,
    ap: 12,
    maxAp: 12,
    marksmanship: 65,
    dexterity: 70,
    strength: 74,
    weaponId: 'MP5',
    traits: [],
    grenades: { M67: 1, M18: 0 },
  },
  {
    id: 'e3',
    name: 'Őr Gamma',
    role: 'Támogató',
    team: 'enemy',
    x: 15,
    y: 9,
    dir: 7, // ÉNy
    stance: 'crouch',
    hp: 85,
    maxHp: 85,
    ap: 12,
    maxAp: 12,
    marksmanship: 72,
    dexterity: 66,
    strength: 72,
    weaponId: 'AK74',
    traits: [],
    grenades: { M67: 0, M18: 1 },
  },
];
