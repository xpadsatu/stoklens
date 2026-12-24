/**
 * Seed Data Awal — MedikaOpt (Stok 1-per-1 per Ukuran Lensa)
 * Matriks Single Vision:
 *   - SPH Plano (0.00) s/d -3.00 (step 0.25) dengan CYL 0.00 s/d -2.00 (step 0.25)
 *   - SPH -3.25 s/d -8.00 (step 0.25) SPH saja (CYL 0.00)
 */

function makeLens({ id, type, features, sph, cyl = 0, add = 0, stock = 0, index = '1.56', side = null }) {
  const typeNames = {
    SV: 'Single Vision',
    KYP: 'Kryptok',
    PROG: 'Progresif'
  };
  const featLabel = features.join(' + ');
  const sphStr = sph === 0 ? 'PLANO' : (sph > 0 ? '+' : '') + sph.toFixed(2);
  const cylStr = cyl !== 0 ? `/C${cyl.toFixed(2)}` : '';
  const addStr = add > 0 ? `/A+${add.toFixed(2)}` : '';
  const sideStr = side ? `-${side}` : '';
  const featCode = features.map((f) => f.replace(/\s+/g, '').slice(0, 3).toUpperCase()).join('-');

  return {
    id,
    sku: `${type}-${featCode}-${sphStr}${cylStr}${addStr}${sideStr}`,
    name: `${typeNames[type]} ${featLabel}`,
    brand: 'MedikaOptics',
    type,
    index,
    features,
    sph,
    cyl,
    add: type === 'SV' ? 0 : add,
    side: type === 'PROG' ? (side || 'R') : null,
    stock
  };
}

/**
 * Generates exact optical matrix:
 * 1) SPH 0.00 (Plano) down to -3.00 (step 0.25), each with CYL 0.00 down to -2.00 (step 0.25)
 * 2) SPH -3.25 down to -8.00 (step 0.25), SPH only (CYL 0.00)
 */
function buildSingleVisionMatrix() {
  const rows = [];
  // Part 1: Plano (0.00) to -3.00 with CYL 0.00 to -2.00
  for (let s = 0; s >= -3.0; s -= 0.25) {
    const sph = Math.round(s * 100) / 100;
    for (let c = 0; c >= -2.0; c -= 0.25) {
      const cyl = Math.round(c * 100) / 100;
      rows.push({ sph, cyl });
    }
  }
  // Part 2: -3.25 to -8.00 SPH only (CYL 0.00)
  for (let s = -3.25; s >= -8.0; s -= 0.25) {
    const sph = Math.round(s * 100) / 100;
    rows.push({ sph, cyl: 0.0 });
  }
  return rows;
}

const SV_MATRIX = buildSingleVisionMatrix();

function defaultStock() {
  return 2;
}

const ALL_FEATURES = [
  { name: 'Anti UV', slug: 'uv' },
  { name: 'Antiradiasi', slug: 'rad' },
  { name: 'Photochromic', slug: 'pho' },
  { name: 'Bluechromic', slug: 'blu' }
];

const SV_LENSES = ALL_FEATURES.flatMap(({ name, slug }) =>
  SV_MATRIX.map(({ sph, cyl }, i) =>
    makeLens({
      id: `sv-${slug}-${i}`,
      type: 'SV',
      features: [name],
      sph,
      cyl,
      stock: defaultStock(),
      index: sph <= -6.0 ? '1.67' : '1.56'
    })
  )
);

/**
 * Kryptok (KYP) matrix:
 * - SPH Plano (0.00) down to -2.00 (step 0.25)
 * - ADD +1.00 up to +3.00 (step 0.25)
 * - Rule: NOT available if |SPH| > ADD (e.g. SPH -1.25 ADD +1.00, SPH -2.00 ADD +1.50, SPH -3.00 ADD +2.00)
 */
function buildKryptokMatrix() {
  const rows = [];
  for (let s = 0; s >= -2.0; s -= 0.25) {
    const sph = Math.round(s * 100) / 100;
    for (let a = 1.0; a <= 3.0; a += 0.25) {
      const add = Math.round(a * 100) / 100;
      if (Math.abs(sph) <= add + 0.001) {
        rows.push({ sph, add });
      }
    }
  }
  return rows;
}

const KYP_MATRIX = buildKryptokMatrix();
const KYP_LENSES = ALL_FEATURES.flatMap(({ name, slug }) =>
  KYP_MATRIX.map(({ sph, add }, i) =>
    makeLens({ id: `kyp-${slug}-${i}`, type: 'KYP', features: [name], sph, cyl: 0.0, add, stock: 2 })
  )
);

// Progresif (PROG) — same size matrix as Kryptok, split separately into Kanan (R) & Kiri (L)
const PROG_LENSES = [];
ALL_FEATURES.forEach(({ name, slug }) => {
  KYP_MATRIX.forEach(({ sph, add }, i) => {
    PROG_LENSES.push(
      makeLens({ id: `prg-${slug}-${i}-r`, type: 'PROG', features: [name], sph, cyl: 0.0, add, side: 'R', stock: 2 }),
      makeLens({ id: `prg-${slug}-${i}-l`, type: 'PROG', features: [name], sph, cyl: 0.0, add, side: 'L', stock: 2 })
    );
  });
});

export const INITIAL_LENSES = [...SV_LENSES, ...KYP_LENSES, ...PROG_LENSES];

export const INITIAL_AUDIT_LOGS = [
  {
    id: 'log-001',
    timestamp: new Date(Date.now() - 1000 * 60 * 180).toISOString(),
    action: 'Stok Masuk',
    lensId: 'sv-uv-36',
    lensName: 'Single Vision Anti UV',
    lensType: 'SV',
    delta: 2,
    rxSummary: 'SPH -1.00 · CYL 0.00',
    note: 'Stok awal matriks Plano s/d -8.00'
  },
  {
    id: 'log-002',
    timestamp: new Date(Date.now() - 1000 * 60 * 90).toISOString(),
    action: 'Potong Stok',
    lensId: 'sv-rad-0',
    lensName: 'Single Vision Radiasi',
    lensType: 'SV',
    delta: -1,
    rxSummary: 'SPH Plano · CYL 0.00 (OD)',
    note: ''
  }
];

export const INITIAL_SETTINGS = {
  id: 'global',
  ownerPin: '1234',
  lowStockThreshold: 3,
  companyName: 'MedikaOpt — Stok Lensa Optik'
};
