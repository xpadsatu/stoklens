/**
 * Modul Pricelist Lensa — MedikaOpt
 * Berdiri sendiri di dalam aplikasi yang sama:
 * - Kalkulator Pricelist (3 Langkah): Resep OD/OS -> Desain & Indeks -> Fitur, Tinting & Harga Live
 * - Kelola Harga (Mode Owner PIN 1234): Edit harga, Export/Import JSON
 * - Penyimpanan Offline-First (LocalStorage) + Sinkronisasi Firestore koleksi `katalog_harga`
 */

import { COLLECTIONS } from './firebase-config.js';
import { formatDiopter } from './store.js';

const PRICELIST_STORAGE_KEY = 'medika_opt_pricelist_v1';
const CATALOG_DOC_ID = 'default_catalog';
const OWNER_PIN = '1234';

const DEFAULT_CATALOG = {
  id: CATALOG_DOC_ID,
  designs: {
    SV: { name: 'Single Vision', price: 150000 },
    KYP: { name: 'Kryptok', price: 300000 },
    PROG: { name: 'Progresif', price: 650000 }
  },
  indexes: [
    { code: '1.56', label: 'Standard', price: 0 },
    { code: '1.61', label: 'Tipis (Aspheric)', price: 150000 },
    { code: '1.67', label: 'Ultra Tipis', price: 350000 },
    { code: '1.74', label: 'Super Tipis', price: 850000 }
  ],
  features: [
    { id: 'anti-uv', name: 'Anti UV', icon: '☀️', price: 50000 },
    { id: 'blueray', name: 'Blueray / Radiasi', icon: '💻', price: 120000 },
    { id: 'photochromic', name: 'Photochromic', icon: '🕶️', price: 200000 },
    { id: 'night-drive', name: 'Night Drive', icon: '🌙', price: 250000 }
  ],
  tintPrice: 100000,
  updatedAt: new Date().toISOString()
};

const TINT_PRESETS = [
  { name: 'Grey Smoke', hex: '#4B5563' },
  { name: 'Brown Amber', hex: '#92400E' },
  { name: 'G-15 Green', hex: '#166534' },
  { name: 'Ocean Blue', hex: '#1D4ED8' },
  { name: 'Rose Pink', hex: '#DB2777' },
  { name: 'Night Yellow', hex: '#CA8A04' },
  { name: 'Soft Violet', hex: '#6D28D9' }
];

const $ = (id) => document.getElementById(id);

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function formatRupiah(num) {
  const n = Math.round(Number(num) || 0);
  return 'Rp ' + n.toLocaleString('id-ID');
}

function hexToRgba(hex, alpha) {
  const clean = String(hex || '#3b82f6').replace('#', '');
  if (clean.length !== 6) return `rgba(59, 130, 246, ${alpha})`;
  const r = parseInt(clean.slice(0, 2), 16);
  const g = parseInt(clean.slice(2, 4), 16);
  const b = parseInt(clean.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export class PricelistModule {
  constructor(syncAdapter, animateEntranceFn) {
    this.syncAdapter = syncAdapter;
    this.animateEntrance = animateEntranceFn;
    this.catalog = this.loadLocal();
    this.adminUnlocked = false;
    this.pinBuffer = '';

    this.ui = {
      step: 1,
      design: 'SV',
      index: '1.56',
      selectedFeatureIds: ['anti-uv'],
      tintEnabled: false,
      tintHex: '#3B82F6',
      tintOpacity: 45
    };
  }

  loadLocal() {
    try {
      const raw = localStorage.getItem(PRICELIST_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return this.normalizeCatalog(parsed);
      }
    } catch (e) {
      console.warn('Gagal memuat katalog harga lokal:', e);
    }
    return structuredClone(DEFAULT_CATALOG);
  }

  normalizeCatalog(raw) {
    let normalizedIndexes = [];
    if (Array.isArray(raw?.indexes) && raw.indexes.length) {
      normalizedIndexes = raw.indexes.map((item, i) => ({
        code: String(item.code || `1.${56 + i}`).trim(),
        label: String(item.label || 'Standard').trim(),
        price: Math.max(0, Number(item.price) || 0)
      }));
    } else if (raw?.indexes && typeof raw.indexes === 'object') {
      normalizedIndexes = Object.entries(raw.indexes).map(([code, info]) => ({
        code: String(code).trim(),
        label: String(info?.label || 'Standard').trim(),
        price: Math.max(0, Number(info?.price) || 0)
      }));
    } else {
      normalizedIndexes = structuredClone(DEFAULT_CATALOG.indexes);
    }

    return {
      id: CATALOG_DOC_ID,
      designs: {
        SV: { name: 'Single Vision', price: Number(raw?.designs?.SV?.price ?? DEFAULT_CATALOG.designs.SV.price) },
        KYP: { name: 'Kryptok', price: Number(raw?.designs?.KYP?.price ?? DEFAULT_CATALOG.designs.KYP.price) },
        PROG: { name: 'Progresif', price: Number(raw?.designs?.PROG?.price ?? DEFAULT_CATALOG.designs.PROG.price) }
      },
      indexes: normalizedIndexes,
      features: Array.isArray(raw?.features) && raw.features.length
        ? raw.features.map((f, idx) => ({
            id: f.id || `feat-${idx}`,
            name: String(f.name || 'Fitur'),
            icon: f.icon || '✨',
            price: Math.max(0, Number(f.price) || 0)
          }))
        : structuredClone(DEFAULT_CATALOG.features),
      tintPrice: Math.max(0, Number(raw?.tintPrice ?? DEFAULT_CATALOG.tintPrice)),
      updatedAt: raw?.updatedAt || new Date().toISOString()
    };
  }

  getIndexInfo(code) {
    return (
      this.catalog.indexes.find((x) => x.code === code) ||
      this.catalog.indexes[0] ||
      { code: '1.56', label: 'Standard', price: 0 }
    );
  }

  saveLocal() {
    try {
      localStorage.setItem(PRICELIST_STORAGE_KEY, JSON.stringify(this.catalog));
    } catch (e) {
      console.warn('Gagal menyimpan katalog harga ke localStorage:', e);
    }
  }

  async saveCatalogAndSync(nextCatalog) {
    this.catalog = this.normalizeCatalog({
      ...nextCatalog,
      updatedAt: new Date().toISOString()
    });
    this.saveLocal();
    if (this.syncAdapter?.connected) {
      await this.syncAdapter.upsertDoc(COLLECTIONS.HARGA, CATALOG_DOC_ID, this.catalog);
    }
    this.renderAll();
  }

  handleRemoteCatalogUpdate(items) {
    if (!items || !items.length) return;
    const remoteDoc = items.find((d) => d.id === CATALOG_DOC_ID) || items[0];
    if (!remoteDoc) return;
    this.catalog = this.normalizeCatalog(remoteDoc);
    this.saveLocal();
    this.renderAll();
  }

  async seedCloudIfEmpty() {
    if (!this.syncAdapter?.connected || !navigator.onLine) return;
    const isEmpty = await this.syncAdapter.isCollectionEmpty(COLLECTIONS.HARGA);
    if (isEmpty) {
      await this.syncAdapter.upsertDoc(COLLECTIONS.HARGA, CATALOG_DOC_ID, this.catalog);
    }
  }

  // ---- Recipe Helpers ----
  getRx() {
    return {
      od: {
        sph: parseFloat($('plOdSph')?.value) || 0,
        cyl: parseFloat($('plOdCyl')?.value) || 0,
        add: parseFloat($('plOdAdd')?.value) || 0
      },
      os: {
        sph: parseFloat($('plOsSph')?.value) || 0,
        cyl: parseFloat($('plOsCyl')?.value) || 0,
        add: parseFloat($('plOsAdd')?.value) || 0
      }
    };
  }

  getRecommendedIndex(rx) {
    const odPower = Math.abs(rx.od.sph) + Math.abs(rx.od.cyl);
    const osPower = Math.abs(rx.os.sph) + Math.abs(rx.os.cyl);
    const maxPower = Math.max(odPower, osPower);
    const ideal =
      maxPower >= 8.0 ? 1.74 : maxPower >= 5.0 ? 1.67 : maxPower >= 3.0 ? 1.61 : 1.56;

    const available = this.catalog.indexes;
    if (!available.length) return { index: '1.56', maxPower };

    // Pick closest available index >= ideal, else highest available
    const sorted = [...available].sort((a, b) => (parseFloat(a.code) || 0) - (parseFloat(b.code) || 0));
    const match = sorted.find((x) => (parseFloat(x.code) || 0) >= ideal - 0.005) || sorted[sorted.length - 1];
    return { index: match.code, maxPower };
  }

  formatEyeText(eye) {
    const parts = [`SPH ${formatDiopter(eye.sph)}`];
    if (eye.cyl !== 0) parts.push(`CYL ${formatDiopter(eye.cyl)}`);
    if (eye.add > 0) parts.push(`ADD ${formatDiopter(eye.add)}`);
    return parts.join(' ');
  }

  // ---- Step Navigation ----
  goToStep(stepNum) {
    const dir = stepNum - this.ui.step;
    this.ui.step = stepNum;

    if (stepNum === 2) {
      const rx = this.getRx();
      const hasAdd = rx.od.add > 0 || rx.os.add > 0;
      if (hasAdd && this.ui.design === 'SV') {
        this.ui.design = 'PROG';
      }
      const rec = this.getRecommendedIndex(rx);
      this.ui.index = rec.index;
    }

    [1, 2, 3].forEach((n) => {
      $(`plStep${n}`)?.classList.toggle('active', n === stepNum);
    });

    this.renderCalculator();
    this.animateEntrance?.($(`plStep${stepNum}`), dir);
  }

  // ---- Renderers ----
  renderCalculator() {
    const rx = this.getRx();
    const hasAdd = rx.od.add > 0 || rx.os.add > 0;
    const recIdx = this.getRecommendedIndex(rx);

    // Step 2 & 3 summary strips
    const baseSummary = `
      <span class="rx-summary-pill">OD: ${escapeHtml(this.formatEyeText(rx.od))}</span>
      <span class="rx-summary-pill">OS: ${escapeHtml(this.formatEyeText(rx.os))}</span>
    `;
    if ($('plStep2Summary')) $('plStep2Summary').innerHTML = baseSummary;
    if ($('plStep3Summary')) {
      const dName = this.catalog.designs[this.ui.design]?.name || this.ui.design;
      $('plStep3Summary').innerHTML =
        baseSummary +
        `<span class="rx-summary-pill" style="border-color:var(--teal-500);">🔎 ${escapeHtml(dName)} · Indeks ${escapeHtml(this.ui.index)}</span>`;
    }

    // Step 2: Designs
    $('plAddRecommendBanner')?.classList.toggle('show', hasAdd);
    ['SV', 'KYP', 'PROG'].forEach((code) => {
      const el = $(`plDesignPrice${code}`);
      if (el) el.textContent = formatRupiah(this.catalog.designs[code]?.price || 0);
    });

    document.querySelectorAll('#plDesignGrid .lens-type-card').forEach((card) => {
      const code = card.dataset.plDesign;
      card.classList.toggle('selected', code === this.ui.design);
      card.classList.toggle('recommended', hasAdd && (code === 'KYP' || code === 'PROG'));
    });

    // Step 2: Indexes with auto recommendation
    if ($('plIndexRecText')) {
      $('plIndexRecText').innerHTML =
        `Power tertinggi resep: <strong>${recIdx.maxPower.toFixed(2)} D</strong> → Rekomendasi otomatis: <strong>Indeks ${recIdx.index}</strong>`;
    }

    const idxGrid = $('plIndexGrid');
    if (idxGrid) {
      if (!this.catalog.indexes.some((x) => x.code === this.ui.index) && this.catalog.indexes[0]) {
        this.ui.index = this.catalog.indexes[0].code;
      }
      idxGrid.innerHTML = this.catalog.indexes
        .map((info) => {
          const isSelected = this.ui.index === info.code;
          const isRec = recIdx.index === info.code;
          return `
            <button type="button" class="pl-index-card ${isSelected ? 'selected' : ''}" data-pl-index="${escapeHtml(info.code)}">
              ${isRec ? '<span class="idx-rec">★ Rekomendasi</span>' : '<span style="height:19px;"></span>'}
              <span class="idx-num">${escapeHtml(info.code)}</span>
              <span class="idx-label">${escapeHtml(info.label)}</span>
              <span class="status-badge info">${info.price > 0 ? '+' + formatRupiah(info.price) : 'Termasuk'}</span>
            </button>
          `;
        })
        .join('');
    }

    // Step 3: Features
    const featGrid = $('plFeatureGrid');
    if (featGrid) {
      featGrid.innerHTML = this.catalog.features
        .map((f) => {
          const isSel = this.ui.selectedFeatureIds.includes(f.id);
          return `
            <button type="button" class="pl-feature-card ${isSel ? 'selected' : ''}" data-pl-feat="${escapeHtml(f.id)}">
              <span style="font-weight:700; font-size:0.9rem;">${escapeHtml(f.icon)} ${escapeHtml(f.name)}</span>
              <span class="pl-feat-price">+${formatRupiah(f.price)}</span>
            </button>
          `;
        })
        .join('');
    }

    // Step 3: Tinting Preview
    this.renderTintingPreview();

    // Step 3: Live Price Breakdown
    this.renderPriceSummary();
  }

  renderTintingPreview() {
    const toggleBtn = $('plTintToggleBtn');
    const controls = $('plTintControls');
    const lensL = $('plTintLensL');
    const lensR = $('plTintLensR');

    if (toggleBtn) {
      toggleBtn.classList.toggle('active', this.ui.tintEnabled);
      toggleBtn.textContent = this.ui.tintEnabled
        ? `🎨 Tinting: Aktif (+${formatRupiah(this.catalog.tintPrice)})`
        : '🎨 Tinting: Nonaktif';
    }
    if (controls) controls.classList.toggle('disabled', !this.ui.tintEnabled);
    if ($('plTintOpacityLabel')) $('plTintOpacityLabel').textContent = `${this.ui.tintOpacity}%`;

    const fill = this.ui.tintEnabled
      ? hexToRgba(this.ui.tintHex, this.ui.tintOpacity / 100)
      : 'rgba(255, 255, 255, 0.35)';
    if (lensL) lensL.style.backgroundColor = fill;
    if (lensR) lensR.style.backgroundColor = fill;

    const presetWrap = $('plTintPresets');
    if (presetWrap) {
      presetWrap.innerHTML = TINT_PRESETS.map((p) => {
        const act = this.ui.tintHex.toUpperCase() === p.hex.toUpperCase();
        return `
          <button type="button" class="tint-preset-btn ${act ? 'active' : ''}" data-tint-hex="${p.hex}">
            <span class="tint-swatch" style="background:${p.hex};"></span>
            <span>${escapeHtml(p.name)}</span>
          </button>
        `;
      }).join('');
    }
  }

  renderPriceSummary() {
    const designInfo = this.catalog.designs[this.ui.design] || { name: this.ui.design, price: 0 };
    const indexInfo = this.getIndexInfo(this.ui.index);
    const chosenFeatures = this.catalog.features.filter((f) =>
      this.ui.selectedFeatureIds.includes(f.id)
    );
    const featTotal = chosenFeatures.reduce((s, f) => s + (Number(f.price) || 0), 0);
    const tintCost = this.ui.tintEnabled ? Number(this.catalog.tintPrice) || 0 : 0;
    const grandTotal =
      (Number(designInfo.price) || 0) +
      (Number(indexInfo.price) || 0) +
      featTotal +
      tintCost;

    const rows = [
      `<div class="pl-breakdown-row"><span>Desain ${escapeHtml(designInfo.name)} (${this.ui.design})</span><strong>${formatRupiah(designInfo.price)}</strong></div>`,
      `<div class="pl-breakdown-row"><span>Indeks Bias ${escapeHtml(this.ui.index)} (${escapeHtml(indexInfo.label)})</span><strong>${indexInfo.price > 0 ? '+' + formatRupiah(indexInfo.price) : 'Rp 0'}</strong></div>`,
      ...chosenFeatures.map(
        (f) => `<div class="pl-breakdown-row"><span>${escapeHtml(f.icon)} ${escapeHtml(f.name)}</span><strong>+${formatRupiah(f.price)}</strong></div>`
      )
    ];

    if (this.ui.tintEnabled) {
      rows.push(
        `<div class="pl-breakdown-row"><span>🎨 Tinting (${escapeHtml(this.ui.tintHex.toUpperCase())} · ${this.ui.tintOpacity}%)</span><strong>+${formatRupiah(tintCost)}</strong></div>`
      );
    }

    if ($('plPriceBreakdown')) $('plPriceBreakdown').innerHTML = rows.join('');
    if ($('plTotalPrice')) $('plTotalPrice').textContent = formatRupiah(grandTotal);
  }

  // ---- Kelola Harga (Mode Owner PIN 1234) ----
  renderAdmin() {
    const gate = $('plPinGate');
    const area = $('plAdminArea');
    if (gate) gate.style.display = this.adminUnlocked ? 'none' : 'flex';
    if (area) area.style.display = this.adminUnlocked ? 'flex' : 'none';
    if (!this.adminUnlocked) return;

    $('admPriceSV').value = this.catalog.designs.SV.price;
    $('admPriceKYP').value = this.catalog.designs.KYP.price;
    $('admPricePROG').value = this.catalog.designs.PROG.price;
    $('admPriceTint').value = this.catalog.tintPrice;

    const idxListEl = $('plAdminIndexesList');
    if (idxListEl) {
      idxListEl.innerHTML = this.catalog.indexes
        .map(
          (idx, i) => `
          <div class="pl-admin-idx-row" data-idx-row="${i}">
            <input type="text" class="input-control adm-idx-code" value="${escapeHtml(idx.code)}" placeholder="1.56" required />
            <input type="text" class="input-control adm-idx-label" value="${escapeHtml(idx.label)}" placeholder="Keterangan" required />
            <input type="number" class="input-control adm-idx-price" value="${Number(idx.price) || 0}" min="0" step="5000" required />
            <button type="button" class="btn btn-danger btn-sm" data-del-adm-idx="${i}" ${this.catalog.indexes.length <= 1 ? 'disabled' : ''}>✕</button>
          </div>
        `
        )
        .join('');
    }

    const listEl = $('plAdminFeaturesList');
    if (listEl) {
      listEl.innerHTML = this.catalog.features
        .map(
          (f, i) => `
          <div class="pl-admin-feat-row" data-feat-idx="${i}">
            <input type="text" class="input-control adm-feat-name" value="${escapeHtml(f.name)}" placeholder="Nama fitur" required />
            <input type="number" class="input-control adm-feat-price" value="${Number(f.price) || 0}" min="0" step="5000" required />
            <button type="button" class="btn btn-danger btn-sm" data-del-adm-feat="${i}" ${this.catalog.features.length <= 1 ? 'disabled' : ''}>✕</button>
          </div>
        `
        )
        .join('');
    }
  }

  updatePinDots() {
    document.querySelectorAll('#plPinDots .pin-dot').forEach((dot, idx) => {
      dot.classList.toggle('filled', idx < this.pinBuffer.length);
    });
  }

  renderAll() {
    this.renderCalculator();
    this.renderAdmin();
  }

  // ---- Events ----
  bindEvents() {
    $('plResetOdBtn')?.addEventListener('click', () => {
      ['plOdSph', 'plOdCyl', 'plOdAdd'].forEach((id) => ($(id).value = '0.00'));
      window.dispatchEvent(new Event('medika:sync-selects'));
    });
    $('plResetOsBtn')?.addEventListener('click', () => {
      ['plOsSph', 'plOsCyl', 'plOsAdd'].forEach((id) => ($(id).value = '0.00'));
      window.dispatchEvent(new Event('medika:sync-selects'));
    });

    // Wizard step buttons
    $('plToStep2Btn')?.addEventListener('click', () => this.goToStep(2));
    $('plBackToStep1Btn')?.addEventListener('click', () => this.goToStep(1));
    $('plEditRxBtn')?.addEventListener('click', () => this.goToStep(1));
    $('plToStep3Btn')?.addEventListener('click', () => this.goToStep(3));
    $('plBackToStep2Btn')?.addEventListener('click', () => this.goToStep(2));
    $('plBackToStep2TopBtn')?.addEventListener('click', () => this.goToStep(2));
    $('plResetAllBtn')?.addEventListener('click', () => {
      this.ui.selectedFeatureIds = ['anti-uv'];
      this.ui.tintEnabled = false;
      this.goToStep(1);
    });

    // Step 2: Design & Index selection
    $('plDesignGrid')?.addEventListener('click', (e) => {
      const card = e.target.closest('[data-pl-design]');
      if (!card) return;
      this.ui.design = card.dataset.plDesign;
      this.renderCalculator();
    });

    $('plIndexGrid')?.addEventListener('click', (e) => {
      const card = e.target.closest('[data-pl-index]');
      if (!card) return;
      this.ui.index = card.dataset.plIndex;
      this.renderCalculator();
    });

    // Step 3: Features multi-select
    $('plFeatureGrid')?.addEventListener('click', (e) => {
      const card = e.target.closest('[data-pl-feat]');
      if (!card) return;
      const fid = card.dataset.plFeat;
      if (this.ui.selectedFeatureIds.includes(fid)) {
        this.ui.selectedFeatureIds = this.ui.selectedFeatureIds.filter((x) => x !== fid);
      } else {
        this.ui.selectedFeatureIds.push(fid);
      }
      this.renderCalculator();
    });

    // Step 3: Tinting controls
    $('plTintToggleBtn')?.addEventListener('click', () => {
      this.ui.tintEnabled = !this.ui.tintEnabled;
      this.renderCalculator();
    });

    $('plTintColorPicker')?.addEventListener('input', (e) => {
      this.ui.tintHex = e.target.value.toUpperCase();
      if ($('plTintHexInput')) $('plTintHexInput').value = this.ui.tintHex;
      this.renderCalculator();
    });

    $('plTintHexInput')?.addEventListener('input', (e) => {
      let val = e.target.value.trim();
      if (!val.startsWith('#')) val = '#' + val;
      if (/^#[0-9a-fA-F]{6}$/.test(val)) {
        this.ui.tintHex = val.toUpperCase();
        if ($('plTintColorPicker')) $('plTintColorPicker').value = this.ui.tintHex;
        this.renderCalculator();
      }
    });

    $('plTintOpacity')?.addEventListener('input', (e) => {
      this.ui.tintOpacity = parseInt(e.target.value, 10) || 45;
      this.renderCalculator();
    });

    $('plTintPresets')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-tint-hex]');
      if (!btn) return;
      this.ui.tintEnabled = true;
      this.ui.tintHex = btn.dataset.tintHex.toUpperCase();
      if ($('plTintHexInput')) $('plTintHexInput').value = this.ui.tintHex;
      if ($('plTintColorPicker')) $('plTintColorPicker').value = this.ui.tintHex;
      this.renderCalculator();
    });

    // PIN Keypad for Kelola Harga
    $('plPinKeypad')?.addEventListener('click', (e) => {
      const key = e.target.closest('[data-pl-pin]')?.dataset.plPin;
      if (!key) return;
      if (key === 'clear') this.pinBuffer = '';
      else if (key === 'back') this.pinBuffer = this.pinBuffer.slice(0, -1);
      else if (this.pinBuffer.length < 4) this.pinBuffer += key;

      this.updatePinDots();
      if ($('plPinError')) $('plPinError').textContent = '';

      if (this.pinBuffer.length === 4) {
        if (this.pinBuffer === OWNER_PIN) {
          this.adminUnlocked = true;
          this.pinBuffer = '';
          this.updatePinDots();
          this.renderAdmin();
        } else {
          if ($('plPinError')) $('plPinError').textContent = 'PIN salah. Default: 1234';
          this.pinBuffer = '';
          setTimeout(() => this.updatePinDots(), 240);
        }
      }
    });

    $('plLockAdminBtn')?.addEventListener('click', () => {
      this.adminUnlocked = false;
      this.renderAdmin();
    });

    // Admin Index Add / Delete
    $('plAddIndexRowBtn')?.addEventListener('click', () => {
      this.catalog.indexes.push({
        code: '1.60',
        label: 'Indeks Baru',
        price: 100000
      });
      this.renderAdmin();
    });

    $('plAdminIndexesList')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del-adm-idx]');
      if (!btn) return;
      const idx = parseInt(btn.dataset.delAdmIdx, 10);
      if (this.catalog.indexes.length > 1) {
        this.catalog.indexes.splice(idx, 1);
        this.renderAdmin();
      }
    });

    // Admin Feature Add / Delete
    $('plAddFeatureRowBtn')?.addEventListener('click', () => {
      this.catalog.features.push({
        id: `feat-${Date.now().toString(36)}`,
        name: 'Fitur Baru',
        icon: '✨',
        price: 100000
      });
      this.renderAdmin();
    });

    $('plAdminFeaturesList')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-del-adm-feat]');
      if (!btn) return;
      const idx = parseInt(btn.dataset.delAdmFeat, 10);
      if (this.catalog.features.length > 1) {
        this.catalog.features.splice(idx, 1);
        this.renderAdmin();
      }
    });

    // Save Catalog Form
    $('plAdminForm')?.addEventListener('submit', async (e) => {
      e.preventDefault();
      const idxRows = [...document.querySelectorAll('#plAdminIndexesList .pl-admin-idx-row')];
      const updatedIndexes = idxRows.map((row) => ({
        code: row.querySelector('.adm-idx-code').value.trim() || '1.56',
        label: row.querySelector('.adm-idx-label').value.trim() || 'Standard',
        price: Math.max(0, Number(row.querySelector('.adm-idx-price').value) || 0)
      }));

      const rows = [...document.querySelectorAll('#plAdminFeaturesList .pl-admin-feat-row')];
      const updatedFeatures = rows.map((row, idx) => {
        const orig = this.catalog.features[idx] || { id: `feat-${idx}`, icon: '✨' };
        return {
          id: orig.id,
          icon: orig.icon || '✨',
          name: row.querySelector('.adm-feat-name').value.trim() || 'Fitur',
          price: Math.max(0, Number(row.querySelector('.adm-feat-price').value) || 0)
        };
      });

      await this.saveCatalogAndSync({
        designs: {
          SV: { name: 'Single Vision', price: Number($('admPriceSV').value) || 0 },
          KYP: { name: 'Kryptok', price: Number($('admPriceKYP').value) || 0 },
          PROG: { name: 'Progresif', price: Number($('admPricePROG').value) || 0 }
        },
        indexes: updatedIndexes,
        features: updatedFeatures,
        tintPrice: Number($('admPriceTint').value) || 0
      });

      const status = $('plAdminSaveStatus');
      if (status) {
        status.textContent = '✓ Katalog harga disimpan & disinkronkan ke katalog_harga.';
        setTimeout(() => (status.textContent = ''), 3500);
      }
    });

    // Export JSON
    $('plExportJsonBtn')?.addEventListener('click', () => {
      const blob = new Blob([JSON.stringify(this.catalog, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `katalog-harga-medikaopt-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    });

    // Import JSON
    $('plImportJsonInput')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        await this.saveCatalogAndSync(parsed);
        const status = $('plAdminSaveStatus');
        if (status) {
          status.textContent = '✓ Katalog harga berhasil diimpor dari JSON.';
          setTimeout(() => (status.textContent = ''), 3500);
        }
      } catch {
        alert('File JSON katalog harga tidak valid.');
      }
      e.target.value = '';
    });
  }

  init() {
    this.bindEvents();
    this.renderAll();
  }
}
