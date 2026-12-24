/**
 * Core Application Store — Stok 1-per-1 per Ukuran Lensa (Tanpa Cabang)
 * Offline-First + Firebase Cloud Firestore (medika-opt)
 */

import {
  INITIAL_LENSES,
  INITIAL_AUDIT_LOGS,
  INITIAL_SETTINGS
} from './seed-data.js';
import { FirestoreSyncAdapter } from './firebase-config.js';

const STORAGE_KEY = 'medika_opt_store_v8';

function uid(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function roundQuarter(val) {
  const n = Number(val) || 0;
  return Math.round(n * 4) / 4;
}

function samePower(a, b) {
  return Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005;
}

function normalizeFeatures(feats) {
  const order = ['Anti UV', 'Antiradiasi', 'Photochromic', 'Bluechromic'];
  const unique = [...new Set((feats || []).filter(Boolean))];
  unique.sort((a, b) => {
    const ia = order.indexOf(a);
    const ib = order.indexOf(b);
    return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
  });
  return unique.length ? unique : ['Anti UV'];
}

function featuresKey(feats) {
  return normalizeFeatures(feats).join('|');
}

export function formatDiopter(val) {
  const num = Number(val);
  if (Number.isNaN(num)) return '0.00';
  const sign = num > 0 ? '+' : '';
  return `${sign}${num.toFixed(2)}`;
}

export function formatLensPower(lens) {
  const sphNum = Number(lens.sph) || 0;
  const cylNum = Number(lens.cyl) || 0;
  const sphLabel = Math.abs(sphNum) < 0.005
    ? 'SPH Plano'
    : `SPH ${formatDiopter(sphNum)}`;

  const parts = [sphLabel];
  // Show CYL 0.00 explicitly for Plano..-3.00 range (or whenever CYL != 0)
  if ((sphNum <= 0 && sphNum >= -3.0 && lens.type === 'SV') || Math.abs(cylNum) >= 0.005) {
    parts.push(`CYL ${formatDiopter(cylNum)}`);
  }
  if (lens.type !== 'SV') {
    parts.push(`ADD ${formatDiopter(lens.add)}`);
  }
  return parts.join(' · ');
}

export function formatRxOneEye(eye) {
  if (!eye) return '-';
  const parts = [`SPH ${formatDiopter(eye.sph)}`];
  if (Number(eye.cyl) !== 0) {
    parts.push(`CYL ${formatDiopter(eye.cyl)}`);
  }
  if (Number(eye.add) > 0) {
    parts.push(`ADD ${formatDiopter(eye.add)}`);
  }
  return parts.join(' ');
}

export function formatRxSummary(rx) {
  if (!rx) return '-';
  return `OD (${formatRxOneEye(rx.od)}) | OS (${formatRxOneEye(rx.os)})`;
}

/**
 * Smart Optical Search:
 * - "plano -1.00" or "plano/-1" => SPH = 0.00 AND CYL = -1.00
 * - "-1.50 -0.50"               => SPH = -1.50 AND CYL = -0.50
 * - "plano +1.50" / "-1 +2"     => SPH = 0/-1 AND ADD = +1.50/+2.00
 * - "-1.00" / "plano"           => matches SPH (or CYL/ADD)
 * Also supports text tokens like "kanan", "kiri", "uv", "bluechromic", etc.
 */
export function matchesOpticalSearch(lens, rawQuery) {
  const q = String(rawQuery || '').trim().toLowerCase().replace(/,/g, '.');
  if (!q) return true;

  const tokens = q.split(/[\s/]+/).filter(Boolean);
  const powerTokens = [];
  const textTokens = [];

  for (const tok of tokens) {
    if (tok === 'plano' || tok === 'pl') {
      powerTokens.push({ val: 0, isPlano: true, hasPlus: false, hasMinus: false, raw: tok });
    } else if (/^[+-]?\d+(\.\d+)?$/.test(tok)) {
      powerTokens.push({
        val: parseFloat(tok),
        isPlano: false,
        hasPlus: tok.startsWith('+'),
        hasMinus: tok.startsWith('-'),
        raw: tok
      });
    } else if (tok !== 'sph' && tok !== 'cyl' && tok !== 'add') {
      textTokens.push(tok);
    }
  }

  // Check text tokens (feature, side, type, sku)
  if (textTokens.length) {
    const sideText = lens.side === 'R' ? 'kanan r od' : lens.side === 'L' ? 'kiri l os' : '';
    const hay = `${lens.name} ${lens.type} ${formatLensPower(lens)} ${sideText} ${(lens.features || []).join(' ')} ${lens.sku}`.toLowerCase();
    for (const t of textTokens) {
      if (!hay.includes(t)) return false;
    }
  }

  // Check positional optical power tokens
  if (powerTokens.length === 1) {
    const p = powerTokens[0];
    if (p.isPlano) {
      return samePower(lens.sph, 0);
    }
    if (p.hasPlus) {
      return samePower(lens.sph, p.val) || (lens.type !== 'SV' && samePower(lens.add, p.val));
    }
    return samePower(lens.sph, p.val) || samePower(lens.cyl, p.val);
  }

  if (powerTokens.length === 2) {
    const [p1, p2] = powerTokens;
    if (!samePower(lens.sph, p1.val)) return false;
    // Second token with '+' (or positive value on KYP/PROG) represents ADD; otherwise CYL
    if (p2.hasPlus || (lens.type !== 'SV' && p2.val > 0)) {
      return lens.type !== 'SV' && samePower(lens.add, p2.val);
    }
    return samePower(lens.cyl, p2.val);
  }

  if (powerTokens.length >= 3) {
    const [p1, p2, p3] = powerTokens;
    return (
      samePower(lens.sph, p1.val) &&
      samePower(lens.cyl, p2.val) &&
      (lens.type === 'SV' ? true : samePower(lens.add, p3.val))
    );
  }

  return true;
}

/**
 * Sort optical powers starting from Plano (0.00), then -0.25, -0.50 ... down to -12.00+,
 * followed by any positive (+) powers.
 */
function opticalSphRank(sph) {
  const n = Number(sph) || 0;
  if (n <= 0) return Math.abs(n); // 0.00 -> 0, -0.25 -> 0.25, -12.00 -> 12
  return 100 + n; // +0.25 -> 100.25 (after minus range)
}

export function sortLensesByPower(list) {
  const typeOrder = { SV: 1, KYP: 2, PROG: 3 };
  return [...list].sort((a, b) => {
    if (a.type !== b.type) return (typeOrder[a.type] || 9) - (typeOrder[b.type] || 9);
    const fa = featuresKey(a.features);
    const fb = featuresKey(b.features);
    if (fa !== fb) return fa.localeCompare(fb);
    const ra = opticalSphRank(a.sph);
    const rb = opticalSphRank(b.sph);
    if (ra !== rb) return ra - rb;
    if (a.cyl !== b.cyl) return Math.abs(a.cyl) - Math.abs(b.cyl);
    if ((a.add || 0) !== (b.add || 0)) return (a.add || 0) - (b.add || 0);
    const sideRank = (s) => (s === 'R' ? 1 : s === 'L' ? 2 : 0);
    return sideRank(a.side) - sideRank(b.side);
  });
}

export class LensStore {
  constructor() {
    this.listeners = new Set();
    this.syncAdapter = new FirestoreSyncAdapter();
    this.syncStatus = {
      mode: 'local',
      label: 'Mode Lokal (Offline-First)',
      detail: 'Tersimpan otomatis di perangkat'
    };
    this.ownerUnlocked = false;
    this.state = this.loadLocal();
  }

  loadLocal() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          lenses: parsed.lenses?.length
            ? parsed.lenses.map((l) => ({
                ...l,
                sph: roundQuarter(l.sph),
                cyl: roundQuarter(l.cyl),
                add: l.type === 'SV' ? 0 : roundQuarter(l.add),
                features: normalizeFeatures(l.features),
                stock: Math.max(0, Math.round(Number(l.stock) || 0))
              }))
            : structuredClone(INITIAL_LENSES),
          auditLogs: Array.isArray(parsed.auditLogs)
            ? parsed.auditLogs
            : structuredClone(INITIAL_AUDIT_LOGS),
          settings: {
            ...INITIAL_SETTINGS,
            ...(parsed.settings || {}),
            lowStockThreshold:
              parsed.settings?.lowStockThreshold === 5
                ? 3
                : (parsed.settings?.lowStockThreshold ?? 3)
          }
        };
      }
    } catch (e) {
      console.warn('Gagal memuat store lokal, memakai seed data:', e);
    }

    return {
      lenses: structuredClone(INITIAL_LENSES),
      auditLogs: structuredClone(INITIAL_AUDIT_LOGS),
      settings: { ...INITIAL_SETTINGS }
    };
  }

  saveLocal() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state));
    } catch (e) {
      console.warn('Gagal menyimpan ke localStorage:', e);
    }
  }

  subscribe(fn) {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  notify() {
    this.saveLocal();
    this.listeners.forEach((fn) => fn(this.state, this.syncStatus));
  }

  async initCloudSync() {
    const ok = await this.syncAdapter.init(
      (colName, items) => {
        if (!items || items.length === 0) return;
        if (colName === 'settings') {
          const globalDoc = items.find((d) => d.id === 'global') || items[0];
          if (globalDoc) {
            this.state.settings = { ...this.state.settings, ...globalDoc };
          }
        } else if (colName === 'auditLogs') {
          this.state.auditLogs = items.sort((a, b) => (b.timestamp || '').localeCompare(a.timestamp || ''));
        } else if (colName === 'lenses') {
          this.state.lenses = items
            .filter((l) => l.sph !== undefined)
            .map((l) => ({
              ...l,
              sph: roundQuarter(l.sph),
              cyl: roundQuarter(l.cyl),
              add: l.type === 'SV' ? 0 : roundQuarter(l.add),
              features: normalizeFeatures(l.features),
              stock: Math.max(0, Math.round(Number(l.stock) || 0))
            }));
        }
        this.notify();
      },
      (status) => {
        this.syncStatus = status;
        this.listeners.forEach((fn) => fn(this.state, this.syncStatus));
      }
    );

    if (ok) {
      await this.pushAllToCloud();
    }
    return ok;
  }

  async pushAllToCloud() {
    if (!this.syncAdapter.connected) return;
    await Promise.all([
      ...this.state.lenses.map((l) => this.syncAdapter.upsertDoc('lenses', l.id, l)),
      ...this.state.auditLogs.slice(0, 60).map((a) => this.syncAdapter.upsertDoc('auditLogs', a.id, a)),
      this.syncAdapter.upsertDoc('settings', 'global', this.state.settings)
    ]);
  }

  setOnlineState(isOnline) {
    if (this.syncAdapter.connected) {
      this.syncStatus = {
        mode: isOnline ? 'cloud' : 'offline',
        label: isOnline
          ? `Cloud Real-Time · ${this.syncAdapter.projectId}`
          : `Offline Cache · ${this.syncAdapter.projectId}`,
        detail: isOnline
          ? 'Sinkronisasi Firestore aktif'
          : 'Perubahan disimpan lokal & otomatis sinkron saat online'
      };
    } else {
      this.syncStatus = {
        mode: isOnline ? 'local' : 'offline',
        label: isOnline ? 'Mode Lokal (Offline-First)' : 'Offline · Penyimpanan Lokal',
        detail: 'Data tersimpan aman di perangkat'
      };
    }
    this.listeners.forEach((fn) => fn(this.state, this.syncStatus));
  }

  getStockStatus(qty) {
    const n = Number(qty) || 0;
    const threshold = Number(this.state.settings.lowStockThreshold) || 3;
    if (n <= 0) return { key: 'habis', label: 'Habis' };
    if (n <= threshold) return { key: 'menipis', label: 'Menipis' };
    return { key: 'aman', label: 'Aman' };
  }

  // ---- Exact Power Prescription Matching ----
  checkEyeMatch(lens, eye) {
    if (lens.type === 'KYP' || lens.type === 'PROG') {
      const sph = Number(eye.sph) || 0;
      const add = Number(eye.add) || 0;
      if (add < 1.0 || sph < -2.0 || sph > 0 || Math.abs(sph) > add + 0.001) {
        return false;
      }
    }
    const sphOk = samePower(lens.sph, eye.sph);
    const cylOk = samePower(lens.cyl, eye.cyl);
    const addOk = lens.type === 'SV' ? true : samePower(lens.add, eye.add);
    return sphOk && cylOk && addOk;
  }

  filterLensesForWizard({ rx, lensType, selectedFeatures = [] }) {
    return this.state.lenses
      .filter((lens) => {
        if (lensType && lens.type !== lensType) return false;
        if (selectedFeatures.length > 0) {
          const hasAll = selectedFeatures.every((f) => (lens.features || []).includes(f));
          if (!hasAll) return false;
        }
        return true;
      })
      .map((lens) => {
        const odOk = lens.type === 'PROG' && lens.side === 'L' ? false : this.checkEyeMatch(lens, rx.od);
        const osOk = lens.type === 'PROG' && lens.side === 'R' ? false : this.checkEyeMatch(lens, rx.os);
        return {
          ...lens,
          rxMatch: {
            odOk,
            osOk,
            bothOk: odOk && osOk,
            anyOk: odOk || osOk
          }
        };
      })
      .filter((item) => item.rxMatch.anyOk)
      .sort((a, b) => {
        if (a.rxMatch.bothOk !== b.rxMatch.bothOk) return a.rxMatch.bothOk ? -1 : 1;
        return (Number(b.stock) || 0) - (Number(a.stock) || 0);
      });
  }

  // ---- Audit Log Helper ----
  addAuditLog(entry) {
    const log = {
      id: uid('log'),
      timestamp: new Date().toISOString(),
      ...entry
    };
    this.state.auditLogs.unshift(log);
    if (this.state.auditLogs.length > 300) {
      this.state.auditLogs = this.state.auditLogs.slice(0, 300);
    }
    this.syncAdapter.upsertDoc('auditLogs', log.id, log);
    return log;
  }

  getPairedResultsForWizard({ rx, lensType, selectedFeatures = [] }) {
    const allFeats = ['Anti UV', 'Antiradiasi', 'Photochromic', 'Bluechromic'];
    const featsToShow = selectedFeatures.length
      ? allFeats.filter((f) => selectedFeatures.includes(f))
      : allFeats;

    return featsToShow.map((feature) => {
      const candidates = this.state.lenses.filter(
        (l) => l.type === lensType && (l.features || []).includes(feature)
      );

      const odLens =
        candidates.find(
          (l) => (l.type !== 'PROG' || l.side === 'R') && this.checkEyeMatch(l, rx.od)
        ) || null;
      const osLens =
        candidates.find(
          (l) => (l.type !== 'PROG' || l.side === 'L') && this.checkEyeMatch(l, rx.os)
        ) || null;

      const odQty = odLens ? Number(odLens.stock) || 0 : 0;
      const osQty = osLens ? Number(osLens.stock) || 0 : 0;
      const sameLens = Boolean(odLens && osLens && odLens.id === osLens.id);

      const canCutOd = odQty >= 1;
      const canCutOs = osQty >= 1;
      const canCutBoth = sameLens ? odQty >= 2 : canCutOd && canCutOs;

      return {
        feature,
        lensType,
        odLens,
        osLens,
        odQty,
        osQty,
        sameLens,
        canCutOd,
        canCutOs,
        canCutBoth
      };
    });
  }

  cutPairedStock({ odLensId, osLensId, eyesMode, note = '' }) {
    const odLens = odLensId ? this.state.lenses.find((l) => l.id === odLensId) : null;
    const osLens = osLensId ? this.state.lenses.find((l) => l.id === osLensId) : null;

    if (eyesMode === 'BOTH') {
      if (!odLens || !osLens) throw new Error('Stok OD atau OS tidak tersedia.');
      if (odLens.id === osLens.id) {
        return this.cutStock({ lensId: odLens.id, eyesMode: 'BOTH', note });
      }
      if ((Number(odLens.stock) || 0) < 1 || (Number(osLens.stock) || 0) < 1) {
        throw new Error('Stok OD atau OS tidak mencukupi.');
      }
      odLens.stock = (Number(odLens.stock) || 0) - 1;
      osLens.stock = (Number(osLens.stock) || 0) - 1;

      this.addAuditLog({
        action: 'Potong Stok',
        lensId: odLens.id,
        lensName: odLens.name,
        lensType: odLens.type,
        delta: -1,
        rxSummary: `${formatLensPower(odLens)} (OD)`,
        note: note.trim() || 'Potong stok OD & OS'
      });
      this.addAuditLog({
        action: 'Potong Stok',
        lensId: osLens.id,
        lensName: osLens.name,
        lensType: osLens.type,
        delta: -1,
        rxSummary: `${formatLensPower(osLens)} (OS)`,
        note: note.trim() || 'Potong stok OD & OS'
      });

      this.syncAdapter.upsertDoc('lenses', odLens.id, odLens);
      this.syncAdapter.upsertDoc('lenses', osLens.id, osLens);
      this.notify();
      return { odLens, osLens };
    }

    if (eyesMode === 'OD') {
      if (!odLens) throw new Error('Stok OD tidak tersedia.');
      return this.cutStock({ lensId: odLens.id, eyesMode: 'OD', note });
    }

    if (!osLens) throw new Error('Stok OS tidak tersedia.');
    return this.cutStock({ lensId: osLens.id, eyesMode: 'OS', note });
  }

  // ---- Stock Cut (Potong Stok) ----
  cutStock({ lensId, eyesMode, note = '' }) {
    const lens = this.state.lenses.find((l) => l.id === lensId);
    if (!lens) throw new Error('Ukuran lensa tidak ditemukan.');

    const qtyToCut = eyesMode === 'BOTH' ? 2 : 1;
    const current = Number(lens.stock) || 0;
    if (current < qtyToCut) {
      throw new Error(`Stok ukuran ini hanya tersisa ${current} pcs.`);
    }

    lens.stock = current - qtyToCut;
    const eyeLabel = eyesMode === 'BOTH' ? 'OD & OS' : eyesMode;

    this.addAuditLog({
      action: 'Potong Stok',
      lensId: lens.id,
      lensName: lens.name,
      lensType: lens.type,
      delta: -qtyToCut,
      rxSummary: `${formatLensPower(lens)} (${eyeLabel})`,
      note: note.trim() || `Potong stok ${eyeLabel}`
    });

    this.syncAdapter.upsertDoc('lenses', lens.id, lens);
    this.notify();
    return lens;
  }

  // ---- Tambah Stok Masuk (Exact 1-per-1 Power) ----
  addIncomingStock({ type, features, sph, cyl, add, qty, index = '1.56', side = null, note = '' }) {
    const amount = parseInt(qty, 10);
    if (!amount || amount <= 0) throw new Error('Jumlah stok masuk harus lebih dari 0.');

    const cleanFeats = normalizeFeatures(features);
    const cleanSph = roundQuarter(sph);
    const cleanCyl = roundQuarter(cyl);
    const cleanAdd = type === 'SV' ? 0 : roundQuarter(add);
    const cleanSide = type === 'PROG' ? (side === 'L' ? 'L' : 'R') : null;
    const fKey = featuresKey(cleanFeats);

    let lens = this.state.lenses.find(
      (l) =>
        l.type === type &&
        (type !== 'PROG' || l.side === cleanSide) &&
        featuresKey(l.features) === fKey &&
        samePower(l.sph, cleanSph) &&
        samePower(l.cyl, cleanCyl) &&
        samePower(l.add, cleanAdd)
    );

    if (lens) {
      lens.stock = (Number(lens.stock) || 0) + amount;
    } else {
      const typeNames = { SV: 'Single Vision', KYP: 'Kryptok', PROG: 'Progresif' };
      const featCode = cleanFeats.map((f) => f.replace(/\s+/g, '').slice(0, 3).toUpperCase()).join('-');
      const cylStr = cleanCyl !== 0 ? `/C${cleanCyl.toFixed(2)}` : '';
      const addStr = cleanAdd > 0 ? `/A+${cleanAdd.toFixed(2)}` : '';
      const sideStr = cleanSide ? `-${cleanSide}` : '';

      lens = {
        id: uid('lns'),
        sku: `${type}-${featCode}-${formatDiopter(cleanSph)}${cylStr}${addStr}${sideStr}`,
        name: `${typeNames[type]} ${cleanFeats.join(' + ')}`,
        brand: 'MedikaOptics',
        type,
        index,
        features: cleanFeats,
        sph: cleanSph,
        cyl: cleanCyl,
        add: cleanAdd,
        side: cleanSide,
        stock: amount
      };
      this.state.lenses.push(lens);
    }

    const sideLabel = cleanSide === 'R' ? ' [Kanan (R)]' : cleanSide === 'L' ? ' [Kiri (L)]' : '';
    this.addAuditLog({
      action: 'Stok Masuk',
      lensId: lens.id,
      lensName: lens.name,
      lensType: lens.type,
      delta: amount,
      rxSummary: `${formatLensPower(lens)}${sideLabel} · ${cleanFeats.join(', ')}`,
      note: (note || '').trim() || 'Input stok masuk'
    });

    this.syncAdapter.upsertDoc('lenses', lens.id, lens);
    this.notify();
    return lens;
  }

  quickIncrementStock(lensId, delta = 1) {
    const lens = this.state.lenses.find((l) => l.id === lensId);
    if (!lens) throw new Error('Lensa tidak ditemukan.');
    const next = Math.max(0, (Number(lens.stock) || 0) + delta);
    const actualDelta = next - (Number(lens.stock) || 0);
    if (actualDelta === 0) return lens;

    lens.stock = next;
    this.addAuditLog({
      action: actualDelta > 0 ? 'Stok Masuk' : 'Potong Stok',
      lensId: lens.id,
      lensName: lens.name,
      lensType: lens.type,
      delta: actualDelta,
      rxSummary: formatLensPower(lens),
      note: actualDelta > 0 ? 'Tambah cepat +1 pcs' : 'Kurang cepat -1 pcs'
    });
    this.syncAdapter.upsertDoc('lenses', lens.id, lens);
    this.notify();
    return lens;
  }

  // ---- Owner Mode & Protected Operations ----
  verifyOwnerPin(pin) {
    if (String(pin) === String(this.state.settings.ownerPin)) {
      this.ownerUnlocked = true;
      this.listeners.forEach((fn) => fn(this.state, this.syncStatus));
      return true;
    }
    return false;
  }

  lockOwnerMode() {
    this.ownerUnlocked = false;
    this.listeners.forEach((fn) => fn(this.state, this.syncStatus));
  }

  requireOwner() {
    if (!this.ownerUnlocked) {
      throw new Error('Akses terkunci. Buka Mode Owner dengan PIN terlebih dahulu.');
    }
  }

  adjustAuditStock({ lensId, newQty, reason }) {
    const lens = this.state.lenses.find((l) => l.id === lensId);
    if (!lens) throw new Error('Lensa tidak ditemukan.');

    const target = Math.max(0, parseInt(newQty, 10) || 0);
    const oldQty = Number(lens.stock) || 0;
    const delta = target - oldQty;

    lens.stock = target;
    this.addAuditLog({
      action: 'Audit Opname',
      lensId: lens.id,
      lensName: lens.name,
      lensType: lens.type,
      delta,
      rxSummary: `${formatLensPower(lens)} (${oldQty} → ${target} pcs)`,
      note: (reason || '').trim() || 'Penyesuaian stock opname oleh Owner'
    });

    this.syncAdapter.upsertDoc('lenses', lens.id, lens);
    this.notify();
  }

  saveMasterLens(payload) {
    this.requireOwner();
    const cleanFeats = normalizeFeatures(payload.features);
    const cleanSph = roundQuarter(payload.sph);
    const cleanCyl = roundQuarter(payload.cyl);
    const cleanAdd = payload.type === 'SV' ? 0 : roundQuarter(payload.add);
    const cleanStock = Math.max(0, parseInt(payload.stock, 10) || 0);

    if (payload.id) {
      const idx = this.state.lenses.findIndex((l) => l.id === payload.id);
      if (idx === -1) throw new Error('Lensa tidak ditemukan.');
      this.state.lenses[idx] = {
        ...this.state.lenses[idx],
        name: payload.name,
        sku: payload.sku,
        type: payload.type,
        index: payload.index || '1.56',
        features: cleanFeats,
        sph: cleanSph,
        cyl: cleanCyl,
        add: cleanAdd,
        stock: cleanStock
      };
      this.syncAdapter.upsertDoc('lenses', payload.id, this.state.lenses[idx]);
    } else {
      const newLens = {
        id: uid('lns'),
        sku: payload.sku || `${payload.type}-${formatDiopter(cleanSph)}`,
        name: payload.name,
        brand: 'MedikaOptics',
        type: payload.type,
        index: payload.index || '1.56',
        features: cleanFeats,
        sph: cleanSph,
        cyl: cleanCyl,
        add: cleanAdd,
        stock: cleanStock
      };
      this.state.lenses.push(newLens);
      this.syncAdapter.upsertDoc('lenses', newLens.id, newLens);
    }
    this.notify();
  }

  deleteMasterLens(lensId) {
    this.requireOwner();
    this.state.lenses = this.state.lenses.filter((l) => l.id !== lensId);
    this.syncAdapter.removeDoc('lenses', lensId);
    this.notify();
  }

  updateSettings({ ownerPin, lowStockThreshold, companyName }) {
    this.requireOwner();
    if (ownerPin) this.state.settings.ownerPin = String(ownerPin).trim();
    if (lowStockThreshold !== undefined) {
      this.state.settings.lowStockThreshold = Math.max(1, parseInt(lowStockThreshold, 10) || 5);
    }
    if (companyName) this.state.settings.companyName = companyName.trim();
    this.syncAdapter.upsertDoc('settings', 'global', this.state.settings);
    this.notify();
  }
}
