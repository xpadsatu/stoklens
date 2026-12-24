/**
 * Main UI Controller — MedikaOpt Stok Lensa Optik (Stok Gabungan Tanpa Cabang)
 */

import {
  LensStore,
  formatDiopter,
  formatLensPower,
  formatRxOneEye,
  formatRxSummary,
  matchesOpticalSearch,
  sortLensesByPower
} from './store.js';
import { exportAuditToPDF } from './pdf-export.js';
import { PricelistModule } from './pricelist.js';

const store = new LensStore();
let pricelistMod = null;

// UI Ephemeral State
const ui = {
  activeView: 'wizard',
  wizardStep: 1,
  selectedLensType: 'SV',
  selectedFeatures: [],
  stockInType: 'SV',
  stockInSide: 'R',
  stockInFeatures: ['Anti UV'],
  stockInListFeature: 'Anti UV',
  stockInListSide: 'ALL',
  stockInSphFilter: 'ALL',
  stockInSearch: '',
  auditSearch: '',
  ownerSearch: '',
  auditTab: 'stock',
  cutEyesMode: 'BOTH',
  cutPairTarget: null,
  pinBuffer: '',
  deferredInstallPrompt: null
};

const VIEW_META = {
  wizard: {
    title: 'Cek Stok Lensa Cepat',
    subtitle: '3 langkah mudah dari resep kacamata ke ketersediaan stok terpadu'
  },
  'stock-in': {
    title: 'Tambah Stok Masuk',
    subtitle: 'Catat penerimaan stok lensa SV, Kryptok, dan Progresif'
  },
  audit: {
    title: 'Audit & Export PDF',
    subtitle: 'Rekap stok terpadu dan riwayat keluar-masuk lensa'
  },
  owner: {
    title: 'Mode Owner & Pengaturan Master',
    subtitle: 'Katalog master lensa, PIN keamanan & sinkronisasi Firebase medika-opt'
  }
};

// ==================== HELPERS ====================
const $ = (id) => document.getElementById(id);

function showToast() {
  // Notifikasi melayang dinonaktifkan agar tampilan tetap bersih
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function openModal(id) {
  const bd = $(id);
  if (!bd) return;
  bd.classList.add('open');
  const box = bd.querySelector('.modal-box');
  if (window.gsap && box) {
    window.gsap.fromTo(
      bd,
      { opacity: 0 },
      { opacity: 1, duration: 0.18, ease: 'power2.out' }
    );
    window.gsap.fromTo(
      box,
      { opacity: 0, y: 14, scale: 0.95 },
      { opacity: 1, y: 0, scale: 1, duration: 0.26, ease: 'back.out(1.4)', force3D: true, clearProps: 'transform' }
    );
  }
}

function closeModal(id) {
  const bd = $(id);
  if (!bd) return;
  if (window.gsap) {
    const box = bd.querySelector('.modal-box');
    window.gsap.to(box, { opacity: 0, y: 10, scale: 0.96, duration: 0.16, ease: 'power2.in' });
    window.gsap.to(bd, {
      opacity: 0,
      duration: 0.16,
      ease: 'power2.in',
      onComplete: () => {
        bd.classList.remove('open');
        window.gsap.set([bd, box], { clearProps: 'all' });
      }
    });
  } else {
    bd.classList.remove('open');
  }
}

function animateEntrance(container, direction = 0) {
  if (!window.gsap || !container) return;
  // Animate only opacity on container (never transform on sticky parent!) and slide inner cards
  window.gsap.fromTo(
    container,
    { opacity: 0 },
    { opacity: 1, duration: 0.22, ease: 'power2.out', clearProps: 'opacity' }
  );
  const xOffset = direction === 0 ? 0 : direction > 0 ? 18 : -18;
  const cards = container.querySelectorAll('.rx-card, .rx-summary-strip, .lens-type-card, .lens-stock-card, .kpi-card');
  if (cards.length && cards.length <= 12) {
    window.gsap.fromTo(
      cards,
      { opacity: 0, x: xOffset, y: 10 },
      { opacity: 1, x: 0, y: 0, duration: 0.28, stagger: 0.04, ease: 'power3.out', force3D: true, clearProps: 'transform,opacity' }
    );
  }
}

function getRxFromInputs() {
  return {
    od: {
      sph: parseFloat($('odSph').value) || 0,
      cyl: parseFloat($('odCyl').value) || 0,
      add: parseFloat($('odAdd').value) || 0
    },
    os: {
      sph: parseFloat($('osSph').value) || 0,
      cyl: parseFloat($('osCyl').value) || 0,
      add: parseFloat($('osAdd').value) || 0
    }
  };
}

function isQuarterStep(val) {
  return Math.abs(Math.round(val * 4) - val * 4) < 0.001;
}

function validateRxInputs() {
  const rx = getRxFromInputs();
  const errors = [];
  ['odSph', 'odCyl', 'odAdd', 'osSph', 'osCyl', 'osAdd'].forEach((id) =>
    $(id).classList.remove('invalid')
  );

  const checkEye = (eye, prefix, label) => {
    if (eye.sph < -20 || eye.sph > 20 || !isQuarterStep(eye.sph)) {
      errors.push(`${label} SPH harus -20.00 s/d +20.00 (kelipatan 0.25).`);
      $(`${prefix}Sph`).classList.add('invalid');
    }
    if (eye.cyl < -6 || eye.cyl > 0 || !isQuarterStep(eye.cyl)) {
      errors.push(`${label} CYL harus -6.00 s/d 0.00 (kelipatan 0.25).`);
      $(`${prefix}Cyl`).classList.add('invalid');
    }
    if (eye.add < 0 || eye.add > 3.0 || (eye.add > 0 && eye.add < 1.0) || !isQuarterStep(eye.add)) {
      errors.push(`${label} ADD harus 0.00 atau +1.00 s/d +3.00 (kelipatan 0.25).`);
      $(`${prefix}Add`).classList.add('invalid');
    }
  };

  checkEye(rx.od, 'od', 'Mata Kanan (OD)');
  checkEye(rx.os, 'os', 'Mata Kiri (OS)');

  const banner = $('rxValidationBanner');
  if (errors.length) {
    $('rxValidationMsg').textContent = errors[0];
    banner.classList.add('show');
    return false;
  }
  banner.classList.remove('show');
  return true;
}

// ==================== DIOPTER SELECT POPULATOR ====================
function buildSphOptionsHtml(sign = 'minus') {
  const vals = [0];
  if (sign === 'plus') {
    for (let v = 0.25; v <= 6.0; v += 0.25) {
      vals.push(Math.round(v * 100) / 100);
    }
  } else {
    for (let v = -0.25; v >= -12.0; v -= 0.25) {
      vals.push(Math.round(v * 100) / 100);
    }
  }
  return vals
    .map((v) => {
      const valStr = v.toFixed(2);
      const label = v === 0 ? 'Plano (0.00)' : formatDiopter(v);
      return `<option value="${valStr}">${label}</option>`;
    })
    .join('');
}

function setSphSignMode(selectId, sign, keepFlippedValue = true) {
  const sel = $(selectId);
  if (!sel) return;
  const prevVal = parseFloat(sel.value) || 0;
  sel.dataset.sphSign = sign;
  sel.innerHTML = buildSphOptionsHtml(sign);

  let nextVal = 0;
  if (keepFlippedValue && Math.abs(prevVal) >= 0.005) {
    const absVal = Math.abs(prevVal);
    nextVal = sign === 'plus' ? Math.min(6.0, absVal) : -Math.min(12.0, absVal);
  }
  sel.value = nextVal.toFixed(2);

  const toggle = document.querySelector(`[data-sph-toggle="${selectId}"]`);
  if (toggle) {
    toggle.querySelectorAll('.sph-sign-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.sign === sign);
    });
  }
  syncGlassSelects();
}

function populateDiopterSelects() {
  const cylValues = [];
  for (let v = 0; v >= -6.0; v -= 0.25) {
    cylValues.push(Math.round(v * 100) / 100);
  }

  const addValues = [0];
  for (let v = 1.0; v <= 3.0; v += 0.25) {
    addValues.push(Math.round(v * 100) / 100);
  }

  const buildOptions = (kind, sign = 'minus') => {
    if (kind === 'sph') {
      return buildSphOptionsHtml(sign);
    }
    if (kind === 'cyl') {
      return cylValues
        .map((v) => `<option value="${v.toFixed(2)}">${formatDiopter(v)}</option>`)
        .join('');
    }
    return addValues
      .map((v) => {
        const label = v === 0 ? '0.00 (Tanpa ADD)' : formatDiopter(v);
        return `<option value="${v.toFixed(2)}">${label}</option>`;
      })
      .join('');
  };

  document.querySelectorAll('select[data-diopter-kind]').forEach((sel) => {
    const defNum = Number(sel.dataset.default) || 0;
    const sign = defNum > 0 ? 'plus' : 'minus';
    if (sel.dataset.diopterKind === 'sph') {
      sel.dataset.sphSign = sign;
    }
    sel.innerHTML = buildOptions(sel.dataset.diopterKind, sign);
    if (sel.dataset.default !== undefined) {
      sel.value = defNum.toFixed(2);
    }
  });

  // Bind − / + SPH sign toggle buttons
  document.querySelectorAll('[data-sph-toggle]').forEach((wrap) => {
    wrap.addEventListener('click', (e) => {
      const btn = e.target.closest('.sph-sign-btn');
      if (!btn) return;
      const targetId = wrap.dataset.sphToggle;
      setSphSignMode(targetId, btn.dataset.sign, true);
      validateRxInputs();
    });
  });

  // Populate SPH quick filter for Stok 1-per-1 list (Plano s/d -8.00)
  const sphFilter = $('stockInSphFilter');
  if (sphFilter) {
    const filterOpts = ['<option value="ALL">Semua Ukuran SPH</option>'];
    for (let v = 0; v >= -8.0; v -= 0.25) {
      const n = Math.round(v * 100) / 100;
      const label = n === 0 ? 'SPH Plano (0.00)' : `SPH ${formatDiopter(n)}`;
      filterOpts.push(`<option value="${n.toFixed(2)}">${label}</option>`);
    }
    sphFilter.innerHTML = filterOpts.join('');
    sphFilter.value = ui.stockInSphFilter;
  }

  initGlassSelects();
  window.addEventListener('medika:sync-selects', syncGlassSelects);
}

// ==================== CUSTOM LIQUID GLASS DROPDOWN ====================
let activeGlassSelect = null;
let glassMenuEl = null;

function ensureGlassMenuEl() {
  if (glassMenuEl) return glassMenuEl;
  glassMenuEl = document.createElement('div');
  glassMenuEl.className = 'glass-select-menu';
  glassMenuEl.setAttribute('role', 'listbox');
  document.body.appendChild(glassMenuEl);

  document.addEventListener('click', (e) => {
    if (!activeGlassSelect) return;
    if (glassMenuEl.contains(e.target) || activeGlassSelect.trigger.contains(e.target)) return;
    closeGlassMenu();
  });

  window.addEventListener('resize', () => closeGlassMenu());
  window.addEventListener('scroll', (e) => {
    if (activeGlassSelect && e.target !== glassMenuEl) closeGlassMenu();
  }, true);

  return glassMenuEl;
}

function closeGlassMenu() {
  if (!activeGlassSelect || !glassMenuEl) return;
  activeGlassSelect.trigger.classList.remove('open');
  glassMenuEl.classList.remove('open');
  activeGlassSelect = null;
}

function syncGlassSelects() {
  document.querySelectorAll('select.diopter-select').forEach((sel) => {
    const labelEl = sel._glassLabel;
    if (!labelEl) return;
    const opt = sel.options[sel.selectedIndex];
    labelEl.textContent = opt ? opt.textContent : sel.value;
  });
}

function openGlassMenu(sel, trigger) {
  const menu = ensureGlassMenuEl();
  if (activeGlassSelect && activeGlassSelect.sel === sel) {
    closeGlassMenu();
    return;
  }
  closeGlassMenu();

  activeGlassSelect = { sel, trigger };
  trigger.classList.add('open');

  const curNum = parseFloat(sel.value);
  menu.innerHTML = [...sel.options]
    .map((opt) => {
      const optNum = parseFloat(opt.value);
      const isSelected =
        opt.value === sel.value ||
        (!Number.isNaN(curNum) && !Number.isNaN(optNum) && Math.abs(optNum - curNum) < 0.005);
      const isPlano = Math.abs(optNum) < 0.005 && opt.textContent.toLowerCase().includes('plano');
      return `<button type="button" class="glass-select-option ${isSelected ? 'selected' : ''} ${isPlano ? 'is-plano' : ''}" data-val="${escapeHtml(opt.value)}">${escapeHtml(opt.textContent)}</button>`;
    })
    .join('');

  // Position menu below trigger (or above if not enough space below)
  const rect = trigger.getBoundingClientRect();
  const menuMaxH = 290;
  const spaceBelow = window.innerHeight - rect.bottom - 16;
  const openUp = spaceBelow < 180 && rect.top > spaceBelow;

  menu.style.width = `${rect.width}px`;
  menu.style.left = `${rect.left}px`;
  if (openUp) {
    menu.style.top = 'auto';
    menu.style.bottom = `${window.innerHeight - rect.top + 6}px`;
    menu.style.maxHeight = `${Math.min(menuMaxH, rect.top - 16)}px`;
  } else {
    menu.style.bottom = 'auto';
    menu.style.top = `${rect.bottom + 6}px`;
    menu.style.maxHeight = `${Math.min(menuMaxH, Math.max(160, spaceBelow))}px`;
  }

  menu.classList.add('open');

  // Auto-scroll selected option to center of dropdown after layout paints
  const centerSelected = () => {
    const selectedBtn = menu.querySelector('.glass-select-option.selected');
    if (!selectedBtn) return;
    const targetTop = selectedBtn.offsetTop - (menu.clientHeight / 2) + (selectedBtn.offsetHeight / 2);
    menu.scrollTop = Math.max(0, targetTop);
  };
  centerSelected();
  requestAnimationFrame(centerSelected);

  if (window.gsap) {
    window.gsap.fromTo(
      menu,
      { opacity: 0, y: openUp ? 8 : -8, scale: 0.98 },
      { opacity: 1, y: 0, scale: 1, duration: 0.18, ease: 'power2.out', force3D: true, clearProps: 'transform' }
    );
  }

  menu.onclick = (e) => {
    const btn = e.target.closest('.glass-select-option');
    if (!btn) return;
    sel.value = btn.dataset.val;
    sel.dispatchEvent(new Event('change', { bubbles: true }));
    syncGlassSelects();
    closeGlassMenu();
    validateRxInputs();
  };
}

function initGlassSelects() {
  document.querySelectorAll('select.diopter-select').forEach((sel) => {
    if (sel._glassEnhanced) {
      syncGlassSelects();
      return;
    }
    sel._glassEnhanced = true;

    const wrap = document.createElement('div');
    wrap.className = 'glass-select-wrap';
    sel.parentNode.insertBefore(wrap, sel);
    wrap.appendChild(sel);
    sel.classList.add('glass-select-native');
    sel.tabIndex = -1;

    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.className = 'glass-select-trigger';
    trigger.innerHTML = `
      <span class="glass-select-label"></span>
      <svg class="glass-select-chevron" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round">
        <path d="M6 9l6 6 6-6" />
      </svg>
    `;
    sel._glassLabel = trigger.querySelector('.glass-select-label');
    wrap.appendChild(trigger);

    trigger.addEventListener('click', () => openGlassMenu(sel, trigger));
  });
  syncGlassSelects();
}

// ==================== THEME & PWA ====================
function initTheme() {
  const saved = localStorage.getItem('medika_opt_theme');
  const prefersDark = window.matchMedia?.('(prefers-color-scheme: dark)').matches;
  const theme = saved || (prefersDark ? 'dark' : 'light');
  applyTheme(theme);
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  localStorage.setItem('medika_opt_theme', theme);
  $('themeIcon').textContent = theme === 'dark' ? '☀️' : '🌙';
}

function initPWA() {
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
      reg.update().catch(() => {});
    }).catch((err) => {
      console.warn('Service Worker gagal terdaftar:', err);
    });

    let refreshing = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (refreshing) return;
      refreshing = true;
      window.location.reload();
    });
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    ui.deferredInstallPrompt = e;
    $('pwaInstallBtn').style.display = 'inline-flex';
  });

  $('pwaInstallBtn').addEventListener('click', async () => {
    if (!ui.deferredInstallPrompt) return;
    ui.deferredInstallPrompt.prompt();
    const { outcome } = await ui.deferredInstallPrompt.userChoice;
    if (outcome === 'accepted') {
      showToast('Aplikasi MedikaOpt berhasil diinstal!', 'success');
      $('pwaInstallBtn').style.display = 'none';
    }
    ui.deferredInstallPrompt = null;
  });

  window.addEventListener('online', () => store.setOnlineState(true));
  window.addEventListener('offline', () => store.setOnlineState(false));
}

// ==================== NAVIGATION ====================
function switchView(viewName) {
  ui.activeView = viewName;
  document.querySelectorAll('.view-section').forEach((sec) => sec.classList.remove('active'));
  const targetSec = $(`view-${viewName}`);
  targetSec?.classList.add('active');

  document.querySelectorAll('.nav-item-btn').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.view === viewName);
  });

  setDrawerOpen(false);
  renderAll();
  pricelistMod?.renderAll();
  animateEntrance(targetSec, 0);
}

function goToWizardStep(stepNum) {
  if (stepNum > 1 && !validateRxInputs()) {
    return;
  }

  const dir = stepNum - ui.wizardStep;
  ui.wizardStep = stepNum;

  if (stepNum === 2) {
    const rx = getRxFromInputs();
    const hasAdd = rx.od.add > 0 || rx.os.add > 0;
    if (!hasAdd) {
      ui.selectedLensType = 'SV';
    } else if (ui.selectedLensType === 'SV') {
      ui.selectedLensType = 'PROG';
    }
  }

  [1, 2, 3].forEach((n) => {
    $(`wizardStep${n}`).classList.toggle('active', n === stepNum);
  });

  renderWizardStepContent();
  animateEntrance($(`wizardStep${stepNum}`), dir);
}

function setDrawerOpen(isOpen) {
  const sidebar = $('sidebar');
  const backdrop = $('sidebarBackdrop');
  if (!sidebar || !backdrop) return;

  if (isOpen) {
    sidebar.classList.add('open');
    backdrop.classList.add('open');
    if (window.gsap) {
      window.gsap.fromTo(backdrop, { opacity: 0 }, { opacity: 1, duration: 0.22, ease: 'power2.out' });
      window.gsap.fromTo(
        sidebar,
        { x: '115%' },
        { x: '0%', duration: 0.3, ease: 'power3.out', force3D: true }
      );
    } else {
      sidebar.style.transform = 'translate3d(0, 0, 0)';
    }
  } else {
    if (window.gsap) {
      window.gsap.to(sidebar, {
        x: '115%',
        duration: 0.24,
        ease: 'power3.in',
        force3D: true,
        onComplete: () => {
          sidebar.classList.remove('open');
        }
      });
      window.gsap.to(backdrop, {
        opacity: 0,
        duration: 0.2,
        ease: 'power2.in',
        onComplete: () => {
          backdrop.classList.remove('open');
          window.gsap.set(backdrop, { clearProps: 'opacity' });
        }
      });
    } else {
      sidebar.style.transform = 'translate3d(120%, 0, 0)';
      sidebar.classList.remove('open');
      backdrop.classList.remove('open');
    }
  }
}

// ==================== RENDERERS ====================
function renderSyncAndOwnerStatus() {
  const { syncStatus } = store;
  $('syncLabel').textContent = syncStatus.label;
  const dot = $('syncDot');
  dot.className = 'sync-dot';
  if (syncStatus.mode === 'cloud') dot.classList.add('cloud');
  else if (syncStatus.mode === 'offline') dot.classList.add('offline');
}

function renderWizardStepContent() {
  const rx = getRxFromInputs();
  const hasAdd = rx.od.add > 0 || rx.os.add > 0;

  const summaryHtml = `
    <span class="rx-summary-pill">OD: ${escapeHtml(formatRxOneEye(rx.od))}</span>
    <span class="rx-summary-pill">OS: ${escapeHtml(formatRxOneEye(rx.os))}</span>
  `;
  $('step2RxSummary').innerHTML = summaryHtml;
  $('step3RxSummary').innerHTML =
    summaryHtml + `<span class="rx-summary-pill" style="border-color:var(--teal-500);">🔎 Jenis: ${ui.selectedLensType}</span>`;

  // Step 2: Disable KYP & PROG when ADD is not filled, or when SPH exceeds ADD / SPH < -2.00
  const isEyeBifocalValid = (eye) =>
    eye.add >= 1.0 && eye.sph <= 0 && eye.sph >= -2.0 && Math.abs(eye.sph) <= eye.add + 0.001;
  const bifocalAvailableForRx = isEyeBifocalValid(rx.od) || isEyeBifocalValid(rx.os);

  if (!hasAdd && (ui.selectedLensType === 'KYP' || ui.selectedLensType === 'PROG')) {
    ui.selectedLensType = 'SV';
  }
  if ((ui.selectedLensType === 'KYP' || ui.selectedLensType === 'PROG') && !bifocalAvailableForRx) {
    ui.selectedLensType = 'SV';
  }

  $('addRecommendBanner').classList.toggle('show', hasAdd && bifocalAvailableForRx);
  document.querySelectorAll('.lens-type-card').forEach((card) => {
    const t = card.dataset.lensType;
    const isLockedNoAdd = !hasAdd && (t === 'KYP' || t === 'PROG');
    const isLockedPowerRule = hasAdd && (t === 'KYP' || t === 'PROG') && !bifocalAvailableForRx;
    const isLocked = isLockedNoAdd || isLockedPowerRule;

    card.disabled = isLocked;
    card.classList.toggle('selected', !isLocked && t === ui.selectedLensType);
    card.classList.toggle('recommended', hasAdd && !isLocked && (t === 'KYP' || t === 'PROG'));

    const countEl = $(`countType${t}`);
    if (countEl) {
      if (isLockedNoAdd) {
        countEl.textContent = '🔒 Isi ADD dahulu';
      } else if (isLockedPowerRule) {
        countEl.textContent = '✕ Tidak tersedia stok';
      } else {
        countEl.textContent = '';
      }
    }
  });

  // Step 3: Feature Filter Pills & Unified 1-Card-Per-Feature (OD + OS together)
  document.querySelectorAll('#featureFilterPills .feature-pill').forEach((pill) => {
    pill.classList.toggle('active', ui.selectedFeatures.includes(pill.dataset.feature));
  });

  const pairedResults = store.getPairedResultsForWizard({
    rx,
    lensType: ui.selectedLensType,
    selectedFeatures: ui.selectedFeatures
  });

  const availCards = pairedResults.filter((p) => p.canCutOd || p.canCutOs).length;
  $('matchedCountBadge').textContent = `${availCards} dari ${pairedResults.length} fitur tersedia`;

  const featIcons = {
    'Anti UV': '☀️',
    Antiradiasi: '💻',
    Photochromic: '🕶️',
    Bluechromic: '✨'
  };

  const grid = $('stockResultsGrid');
  grid.innerHTML = pairedResults
    .map((item) => {
      const odStatus = store.getStockStatus(item.odQty);
      const osStatus = store.getStockStatus(item.osQty);
      const canAny = item.canCutOd || item.canCutOs;

      let overallBadge = `<span class="status-badge habis">Tidak Tersedia Stok</span>`;
      if (item.canCutBoth) {
        overallBadge = `<span class="status-badge aman">Lengkap OD &amp; OS</span>`;
      } else if (item.canCutOd || item.canCutOs) {
        overallBadge = `<span class="status-badge menipis">Sebagian Tersedia</span>`;
      }

      const odStockHtml = item.canCutOd
        ? `<span class="status-badge ${odStatus.key}" style="font-size:0.9rem; padding:5px 12px;">${item.odQty}pcs</span>`
        : `<span class="status-badge habis" style="font-size:0.78rem; padding:5px 10px;">Tidak tersedia stok</span>`;

      const osStockHtml = item.canCutOs
        ? `<span class="status-badge ${osStatus.key}" style="font-size:0.9rem; padding:5px 12px;">${item.osQty}pcs</span>`
        : `<span class="status-badge habis" style="font-size:0.78rem; padding:5px 10px;">Tidak tersedia stok</span>`;

      const odPowerText = item.odLens
        ? formatLensPower(item.odLens)
        : formatRxOneEye(rx.od);
      const osPowerText = item.osLens
        ? formatLensPower(item.osLens)
        : formatRxOneEye(rx.os);

      return `
        <article class="lens-stock-card glass">
          <div class="lens-card-top">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
              <span style="font-size:1.15rem;">${featIcons[item.feature] || '🔎'}</span>
              <h4 style="font-size:1.08rem; font-weight:800;">${escapeHtml(item.feature)}</h4>
              <span class="feature-tag">${escapeHtml(item.lensType)}</span>
            </div>
            ${overallBadge}
          </div>

          <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px;">
            <div class="branch-stock-box ${item.canCutOd ? 'active-branch' : ''}" style="gap:8px; padding:12px;">
              <span class="eye-badge od" style="width:fit-content; padding:3px 9px; font-size:0.74rem;">👁️ Kanan (OD)</span>
              <div style="font-size:0.95rem; font-weight:800;">${escapeHtml(odPowerText)}</div>
              <div>${odStockHtml}</div>
            </div>
            <div class="branch-stock-box ${item.canCutOs ? 'active-branch' : ''}" style="gap:8px; padding:12px;">
              <span class="eye-badge os" style="width:fit-content; padding:3px 9px; font-size:0.74rem;">👁️ Kiri (OS)</span>
              <div style="font-size:0.95rem; font-weight:800;">${escapeHtml(osPowerText)}</div>
              <div>${osStockHtml}</div>
            </div>
          </div>

          <div class="lens-card-actions">
            <button type="button" class="btn btn-lime btn-sm" data-cut-feature="${escapeHtml(item.feature)}" ${canAny ? '' : 'disabled'}>
              ✂️ Potong Stok
            </button>
          </div>
        </article>
      `;
    })
    .join('');
}

// ==================== TAMBAH STOK VIEW (1-PER-1 PER UKURAN) ====================
function renderStockInView() {
  const typeLabels = {
    SV: 'Single Vision (SV)',
    KYP: 'Kryptok (KYP)',
    PROG: 'Progresif (PROG)'
  };

  document.querySelectorAll('#stockInTypeTabs .tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.type === ui.stockInType);
  });

  const showAdd = ui.stockInType === 'KYP' || ui.stockInType === 'PROG';
  const isProg = ui.stockInType === 'PROG';
  document.querySelectorAll('.stock-in-add-field').forEach((el) => {
    el.style.display = showAdd ? 'flex' : 'none';
  });
  $('inSideGroup').style.display = isProg ? 'flex' : 'none';
  $('stockInListSideFilter').style.display = isProg ? 'inline-flex' : 'none';

  document.querySelectorAll('#inSidePills .tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.inSide === ui.stockInSide);
  });
  document.querySelectorAll('#stockInListSideFilter .tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.listSide === ui.stockInListSide);
  });

  const subtitles = {
    SV: 'Urutan: <strong>SPH Plano s/d −3.00 (CYL 0.00 s/d −2.00)</strong>, dilanjutkan <strong>SPH −3.25 s/d −8.00</strong>.',
    KYP: 'Urutan: <strong>SPH Plano s/d −2.00</strong> dengan <strong>ADD +1.00 s/d +3.00</strong> (tidak tersedia jika SPH melebihi ADD).',
    PROG: 'Stok <strong>Kanan (R)</strong> dan <strong>Kiri (L)</strong> terpisah · <strong>SPH Plano s/d −2.00</strong>, <strong>ADD +1.00 s/d +3.00</strong>.'
  };
  $('stockInCatalogSubtitle').innerHTML = subtitles[ui.stockInType] || '';

  document.querySelectorAll('#inFeaturePills .feature-pill').forEach((p) => {
    p.classList.toggle('active', ui.stockInFeatures.includes(p.dataset.inFeature));
  });

  document.querySelectorAll('#stockInListFeatureFilter .feature-pill').forEach((p) => {
    p.classList.toggle('active', p.dataset.listFeature === ui.stockInListFeature);
  });

  const matchingLenses = sortLensesByPower(
    store.state.lenses.filter((l) => {
      if (l.type !== ui.stockInType) return false;
      if (isProg && ui.stockInListSide !== 'ALL' && l.side !== ui.stockInListSide) return false;
      if (ui.stockInListFeature !== 'ALL' && !(l.features || []).includes(ui.stockInListFeature)) {
        return false;
      }
      if (ui.stockInSphFilter !== 'ALL') {
        const targetSph = parseFloat(ui.stockInSphFilter);
        if (Math.abs((Number(l.sph) || 0) - targetSph) >= 0.005) return false;
      }
      return matchesOpticalSearch(l, ui.stockInSearch);
    })
  );

  $('stockInCatalogHeading').textContent = `Stok Lensa 1-per-1 — ${typeLabels[ui.stockInType] || ui.stockInType}`;
  $('stockInCatalogCount').textContent = `${matchingLenses.length} ukuran`;

  const listEl = $('stockInCatalogList');
  if (!matchingLenses.length) {
    listEl.innerHTML = `<div class="empty-state"><p>Belum ada ukuran lensa yang cocok untuk ${escapeHtml(typeLabels[ui.stockInType])}.</p></div>`;
    return;
  }

  listEl.innerHTML = matchingLenses
    .map((l) => {
      const qty = Number(l.stock) || 0;
      const st = store.getStockStatus(qty);
      const sideTag = l.side === 'R'
        ? `<span class="eye-badge od" style="padding:4px 10px; font-size:0.8rem;">Kanan (R)</span>`
        : l.side === 'L'
          ? `<span class="eye-badge os" style="padding:4px 10px; font-size:0.8rem;">Kiri (L)</span>`
          : '';

      return `
        <div class="vertical-lens-row">
          <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
            <span class="diopter-badge-lg">${escapeHtml(formatLensPower(l))}</span>
            ${sideTag}
            <div class="feature-tags">
              ${(l.features || []).map((f) => `<span class="feature-tag">${escapeHtml(f)}</span>`).join('')}
            </div>
          </div>
          <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <span class="status-badge ${st.key}" style="font-size:0.9rem; padding:6px 14px;">${qty}pcs</span>
            <button type="button" class="btn btn-glass btn-sm" style="min-width:40px; font-size:1.05rem;" data-quick-delta="-1" data-quick-id="${l.id}" ${qty <= 0 ? 'disabled' : ''}>−</button>
            <button type="button" class="btn btn-lime btn-sm" style="min-width:40px; font-size:1.05rem;" data-quick-delta="1" data-quick-id="${l.id}">+</button>
            <button type="button" class="btn btn-glass btn-sm" data-pick-stock-in="${l.id}">Isi Form</button>
          </div>
        </div>
      `;
    })
    .join('');
}

// ==================== AUDIT & PDF VIEW ====================
function renderAuditView() {
  const { lenses, auditLogs } = store.state;

  let totalStock = 0;
  let lowCount = 0;
  let emptyCount = 0;
  lenses.forEach((l) => {
    const q = Number(l.stock) || 0;
    totalStock += q;
    const st = store.getStockStatus(q).key;
    if (st === 'menipis') lowCount += 1;
    if (st === 'habis') emptyCount += 1;
  });

  $('auditKpiGrid').innerHTML = `
    <div class="kpi-card glass"><span>Total Katalog SKU</span><strong>${lenses.length}</strong></div>
    <div class="kpi-card glass"><span>Total Stok Terpadu</span><strong>${totalStock} <small style="font-size:0.85rem;font-weight:600;">pcs</small></strong></div>
    <div class="kpi-card glass"><span>Stok Menipis</span><strong style="color:var(--status-low-text);">${lowCount}</strong></div>
    <div class="kpi-card glass"><span>Stok Habis</span><strong style="color:var(--status-empty-text);">${emptyCount}</strong></div>
  `;

  document.querySelectorAll('#auditSubTabs .tab-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.auditTab === ui.auditTab);
  });

  const container = $('auditTableContainer');

  if (ui.auditTab === 'stock') {
    const sorted = sortLensesByPower(
      lenses.filter((l) => matchesOpticalSearch(l, ui.auditSearch))
    );
    const rows = sorted
      .map((l) => {
        const q = Number(l.stock) || 0;
        const st = store.getStockStatus(q);
        const adjBtn = `<button type="button" class="btn btn-glass btn-sm" style="min-height:28px;padding:3px 9px;font-size:0.74rem;margin-left:8px;" data-adjust-lens="${l.id}">✎ Opname</button>`;
        return `
          <tr>
            <td><strong>${escapeHtml(formatLensPower(l))}</strong>${l.side ? ` <span class="feature-tag">${l.side === 'R' ? 'Kanan (R)' : 'Kiri (L)'}</span>` : ''}</td>
            <td><span class="feature-tag">${escapeHtml(l.type)}</span></td>
            <td>${(l.features || []).map((f) => `<span class="feature-tag">${escapeHtml(f)}</span>`).join(' ')}</td>
            <td><strong>${q}pcs</strong>${adjBtn}</td>
            <td><span class="status-badge ${st.key}">${st.label}</span></td>
          </tr>
        `;
      })
      .join('');

    container.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead>
            <tr><th>Ukuran</th><th>Jenis</th><th>Fitur</th><th>Stok</th><th>Status</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
    `;
  } else {
    const rows = auditLogs
      .slice(0, 80)
      .map(
        (l) => `
        <tr>
          <td>${new Date(l.timestamp).toLocaleString('id-ID')}</td>
          <td><strong>${escapeHtml(l.action)}</strong></td>
          <td>${escapeHtml(l.lensName)} (${escapeHtml(l.lensType || '-')})</td>
          <td style="font-weight:800; color:${l.delta >= 0 ? 'var(--status-safe-text)' : 'var(--status-empty-text)'};">${l.delta > 0 ? '+' : ''}${l.delta}</td>
          <td style="font-size:0.78rem;">${escapeHtml(l.rxSummary || '-')}</td>
        </tr>
      `
      )
      .join('');
    container.innerHTML = `
      <div class="table-wrap">
        <table class="data-table">
          <thead><tr><th>Waktu</th><th>Aksi</th><th>Lensa</th><th>Delta</th><th>Ukuran</th></tr></thead>
          <tbody>${rows || '<tr><td colspan="5" style="text-align:center;">Belum ada log transaksi.</td></tr>'}</tbody>
        </table>
      </div>
    `;
  }
}

function renderAll() {
  renderSyncAndOwnerStatus();
  renderWizardStepContent();
  renderStockInView();
  renderAuditView();
}

// ==================== MODAL OPENERS ====================
function openCutStockModal(featureName) {
  const rx = getRxFromInputs();
  const item = store
    .getPairedResultsForWizard({
      rx,
      lensType: ui.selectedLensType,
      selectedFeatures: [featureName]
    })[0];

  if (!item || (!item.canCutOd && !item.canCutOs)) return;

  ui.cutPairTarget = item;
  $('cutLensId').value = featureName;

  if (item.canCutBoth) ui.cutEyesMode = 'BOTH';
  else if (item.canCutOd) ui.cutEyesMode = 'OD';
  else ui.cutEyesMode = 'OS';

  const odText = item.canCutOd
    ? `${formatLensPower(item.odLens)} (Stok: ${item.odQty}pcs)`
    : 'Tidak tersedia stok';
  const osText = item.canCutOs
    ? `${formatLensPower(item.osLens)} (Stok: ${item.osQty}pcs)`
    : 'Tidak tersedia stok';

  $('cutStockInfo').innerHTML = `
    <strong>${escapeHtml(item.feature)} (${escapeHtml(item.lensType)})</strong><br/>
    Kanan (OD): <strong>${escapeHtml(odText)}</strong><br/>
    Kiri (OS): <strong>${escapeHtml(osText)}</strong>
  `;

  document.querySelectorAll('#cutEyesOptions .tab-btn').forEach((btn) => {
    const mode = btn.dataset.eyes;
    btn.classList.toggle('active', mode === ui.cutEyesMode);
    if (mode === 'BOTH') btn.disabled = !item.canCutBoth;
    else if (mode === 'OD') btn.disabled = !item.canCutOd;
    else if (mode === 'OS') btn.disabled = !item.canCutOs;
  });

  openModal('cutStockModal');
}

// ==================== EVENT WIRING ====================
function bindEvents() {
  document.querySelectorAll('.nav-item-btn, [data-go-view]').forEach((btn) => {
    btn.addEventListener('click', () => switchView(btn.dataset.view || btn.dataset.goView));
  });

  $('mobileMenuBtn').addEventListener('click', () => {
    setDrawerOpen(!$('sidebar').classList.contains('open'));
  });
  $('closeSidebarBtn')?.addEventListener('click', () => setDrawerOpen(false));
  $('sidebarBackdrop').addEventListener('click', () => setDrawerOpen(false));

  $('themeToggleBtn').addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    applyTheme(cur === 'dark' ? 'light' : 'dark');
  });

  // Stepper +/- touch buttons (supports both <select> diopter pickers and <input type="number">)
  document.querySelectorAll('[data-step-target]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = $(btn.dataset.stepTarget);
      if (!target) return;
      const delta = parseFloat(btn.dataset.delta);

      if (target.tagName === 'SELECT') {
        const cur = parseFloat(target.value) || 0;
        const desired = Math.round((cur + delta) * 100) / 100;
        const desiredStr = desired.toFixed(2);
        const opt = [...target.options].find((o) => o.value === desiredStr);
        if (opt) {
          target.value = desiredStr;
        } else {
          // Fallback: step by option index
          const nextIdx = delta < 0 ? target.selectedIndex + 1 : target.selectedIndex - 1;
          if (nextIdx >= 0 && nextIdx < target.options.length) {
            target.selectedIndex = nextIdx;
          }
        }
      } else {
        const min = parseFloat(target.min);
        const max = parseFloat(target.max);
        let next = (parseFloat(target.value) || 0) + delta;
        if (!Number.isNaN(min)) next = Math.max(min, next);
        if (!Number.isNaN(max)) next = Math.min(max, next);
        target.value = Math.abs(delta) < 1 ? next.toFixed(2) : Math.round(next);
      }
      validateRxInputs();
    });
  });

  const resetOd = () => {
    ['odSph', 'odCyl', 'odAdd'].forEach((id) => {
      $(id).value = '0.00';
    });
    syncGlassSelects();
    validateRxInputs();
  };

  const resetOs = () => {
    ['osSph', 'osCyl', 'osAdd'].forEach((id) => {
      $(id).value = '0.00';
    });
    syncGlassSelects();
    validateRxInputs();
  };

  const resetRx = () => {
    resetOd();
    resetOs();
    ui.selectedFeatures = [];
  };

  $('resetOdBtn').addEventListener('click', () => {
    resetOd();
    showToast('Ukuran Mata Kanan (OD) direset ke 0.00.', 'info');
  });

  $('resetOsBtn').addEventListener('click', () => {
    resetOs();
    showToast('Ukuran Mata Kiri (OS) direset ke 0.00.', 'info');
  });

  // Wizard Step Navigation
  $('toStep2Btn').addEventListener('click', () => goToWizardStep(2));
  $('backToStep1Btn').addEventListener('click', () => goToWizardStep(1));
  $('editRxFromStep2Btn').addEventListener('click', () => goToWizardStep(1));
  $('toStep3Btn').addEventListener('click', () => goToWizardStep(3));
  $('backToStep2Btn').addEventListener('click', () => goToWizardStep(2));
  $('backToStep2TopBtn').addEventListener('click', () => goToWizardStep(2));
  $('newCheckFromStep3Btn').addEventListener('click', () => {
    resetRx();
    goToWizardStep(1);
  });

  $('lensTypeGrid').addEventListener('click', (e) => {
    const card = e.target.closest('.lens-type-card');
    if (!card || card.disabled) return;
    ui.selectedLensType = card.dataset.lensType;
    renderWizardStepContent();
  });

  $('featureFilterPills').addEventListener('click', (e) => {
    const pill = e.target.closest('.feature-pill');
    if (!pill) return;
    const feat = pill.dataset.feature;
    if (ui.selectedFeatures.length === 1 && ui.selectedFeatures[0] === feat) {
      ui.selectedFeatures = [];
    } else {
      ui.selectedFeatures = [feat];
    }
    renderWizardStepContent();
  });

  $('stockResultsGrid').addEventListener('click', (e) => {
    const cutBtn = e.target.closest('[data-cut-feature]');
    if (cutBtn) {
      openCutStockModal(cutBtn.dataset.cutFeature);
    }
  });

  // Cut Stock Modal
  $('cutEyesOptions').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn || btn.disabled) return;
    ui.cutEyesMode = btn.dataset.eyes;
    document.querySelectorAll('#cutEyesOptions .tab-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
  });

  $('cutStockForm').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!ui.cutPairTarget) return;
    try {
      store.cutPairedStock({
        odLensId: ui.cutPairTarget.odLens?.id || null,
        osLensId: ui.cutPairTarget.osLens?.id || null,
        eyesMode: ui.cutEyesMode
      });
      closeModal('cutStockModal');
    } catch (err) {
      alert(err.message);
    }
  });

  // Tambah Stok Terpisah (1-per-1 per ukuran)
  $('stockInTypeTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn) return;
    ui.stockInType = btn.dataset.type;
    renderStockInView();
  });

  let searchTimer = null;
  const scheduleRender = (fn) => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(fn, 80);
  };

  $('stockInSearchInput').addEventListener('input', (e) => {
    ui.stockInSearch = e.target.value;
    scheduleRender(renderStockInView);
  });

  $('auditSearchInput').addEventListener('input', (e) => {
    ui.auditSearch = e.target.value;
    scheduleRender(renderAuditView);
  });

  $('stockInSphFilter').addEventListener('change', (e) => {
    ui.stockInSphFilter = e.target.value;
    renderStockInView();
  });

  $('stockInListFeatureFilter').addEventListener('click', (e) => {
    const pill = e.target.closest('[data-list-feature]');
    if (!pill) return;
    ui.stockInListFeature = pill.dataset.listFeature;
    renderStockInView();
  });

  $('stockInListSideFilter').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-list-side]');
    if (!btn) return;
    ui.stockInListSide = btn.dataset.listSide;
    renderStockInView();
  });

  $('inSidePills').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-in-side]');
    if (!btn) return;
    ui.stockInSide = btn.dataset.inSide;
    renderStockInView();
  });

  $('stockInCatalogList').addEventListener('click', (e) => {
    const quickBtn = e.target.closest('[data-quick-id]');
    if (quickBtn) {
      const delta = parseInt(quickBtn.dataset.quickDelta, 10);
      try {
        const updated = store.quickIncrementStock(quickBtn.dataset.quickId, delta);
        showToast(`${updated.name} (${formatLensPower(updated)}) → stok ${updated.stock} pcs`, 'success');
      } catch (err) {
        showToast(err.message, 'error');
      }
      return;
    }

    const pickBtn = e.target.closest('[data-pick-stock-in]');
    if (!pickBtn) return;
    const lens = store.state.lenses.find((l) => l.id === pickBtn.dataset.pickStockIn);
    if (!lens) return;
    const sphVal = Number(lens.sph) || 0;
    setSphSignMode('inSph', sphVal > 0 ? 'plus' : 'minus', false);
    $('inSph').value = sphVal.toFixed(2);
    $('inCyl').value = Number(lens.cyl).toFixed(2);
    if (lens.type !== 'SV') $('inAdd').value = Number(lens.add).toFixed(2);
    if (lens.type === 'PROG' && lens.side) ui.stockInSide = lens.side;
    ui.stockInFeatures = [...(lens.features || ['Anti UV'])];
    syncGlassSelects();
    renderStockInView();
    $('inQty').focus();
    showToast(`Ukuran ${formatLensPower(lens)} dimuat ke form.`, 'info');
  });

  $('inFeaturePills').addEventListener('click', (e) => {
    const pill = e.target.closest('.feature-pill');
    if (!pill) return;
    ui.stockInFeatures = [pill.dataset.inFeature];
    renderStockInView();
  });

  $('stockInForm').addEventListener('reset', () => {
    setTimeout(syncGlassSelects, 0);
  });

  $('stockInForm').addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      const hasAddType = ui.stockInType === 'KYP' || ui.stockInType === 'PROG';
      store.addIncomingStock({
        type: ui.stockInType,
        side: ui.stockInType === 'PROG' ? ui.stockInSide : null,
        features: [...ui.stockInFeatures],
        sph: parseFloat($('inSph').value) || 0,
        cyl: parseFloat($('inCyl').value) || 0,
        add: hasAddType ? (parseFloat($('inAdd').value) || 0) : 0,
        qty: $('inQty').value
      });
    } catch (err) {
      showToast(err.message, 'error');
    }
  });

  // Audit & PDF
  $('auditSubTabs').addEventListener('click', (e) => {
    const btn = e.target.closest('.tab-btn');
    if (!btn) return;
    ui.auditTab = btn.dataset.auditTab;
    renderAuditView();
  });

  $('exportPdfBtn').addEventListener('click', () => {
    const res = exportAuditToPDF(store);
    showToast(
      res.method === 'jspdf'
        ? 'Laporan Audit PDF berhasil diunduh!'
        : 'Membuka dialog cetak PDF (Mode Offline).',
      'success'
    );
  });

  $('auditTableContainer').addEventListener('click', (e) => {
    const btn = e.target.closest('[data-adjust-lens]');
    if (!btn) return;
    const lens = store.state.lenses.find((l) => l.id === btn.dataset.adjustLens);
    if (!lens) return;
    $('adjLensId').value = lens.id;
    $('adjInfo').textContent = `${formatLensPower(lens)} (${(lens.features || []).join(', ')}) — Stok saat ini: ${Number(lens.stock) || 0}pcs`;
    $('adjNewQty').value = Number(lens.stock) || 0;
    openModal('auditAdjustModal');
  });

  $('auditAdjustForm').addEventListener('submit', (e) => {
    e.preventDefault();
    try {
      store.adjustAuditStock({
        lensId: $('adjLensId').value,
        newQty: $('adjNewQty').value
      });
      closeModal('auditAdjustModal');
    } catch (err) {
      alert(err.message);
    }
  });

  document.querySelectorAll('[data-close-modal]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.closeModal));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bd) => {
    bd.addEventListener('click', (e) => {
      if (e.target === bd) bd.classList.remove('open');
    });
  });
}

// ==================== BOOTSTRAP ====================
async function init() {
  initTheme();
  populateDiopterSelects();
  initPWA();
  bindEvents();

  pricelistMod = new PricelistModule(store.syncAdapter, animateEntrance);
  store.onHargaUpdate = (items) => pricelistMod.handleRemoteCatalogUpdate(items);
  pricelistMod.init();

  store.subscribe(() => renderAll());
  renderAll();
  const ok = await store.initCloudSync();
  if (ok) {
    await pricelistMod.seedCloudIfEmpty();
  }
}

init();
