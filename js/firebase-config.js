/**
 * Firebase Cloud Firestore Configuration — Proyek: medika-opt
 *
 * Cara mengaktifkan sinkronisasi cloud real-time:
 * 1. Isi `apiKey`, `messagingSenderId`, dan `appId` dari Firebase Console
 *    (Project Settings -> Your apps -> Web App pada proyek `medika-opt`),
 *    ATAU masukkan langsung melalui menu Mode Owner -> Pengaturan Cloud di aplikasi.
 * 2. Selama `apiKey` belum diisi atau perangkat sedang offline, aplikasi otomatis
 *    berjalan penuh dalam mode Offline-First (LocalStorage).
 */

export const FIREBASE_CONFIG_STORAGE_KEY = 'medika_opt_firebase_cfg_v1';

export const DEFAULT_FIREBASE_CONFIG = {
  apiKey: '',
  authDomain: 'medika-opt.firebaseapp.com',
  projectId: 'medika-opt',
  storageBucket: 'medika-opt.appspot.com',
  messagingSenderId: '',
  appId: ''
};

export function getActiveFirebaseConfig() {
  try {
    const saved = localStorage.getItem(FIREBASE_CONFIG_STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved);
      return { ...DEFAULT_FIREBASE_CONFIG, ...parsed };
    }
  } catch (e) {
    console.warn('Gagal membaca konfigurasi Firebase lokal:', e);
  }
  return { ...DEFAULT_FIREBASE_CONFIG };
}

export function saveFirebaseConfig(cfg) {
  const merged = {
    ...DEFAULT_FIREBASE_CONFIG,
    ...cfg,
    projectId: (cfg.projectId || 'medika-opt').trim()
  };
  localStorage.setItem(FIREBASE_CONFIG_STORAGE_KEY, JSON.stringify(merged));
  return merged;
}

export function hasValidFirebaseConfig(cfg = getActiveFirebaseConfig()) {
  return Boolean(cfg && cfg.apiKey && cfg.projectId && cfg.appId);
}

/**
 * Firestore Sync Adapter (Dynamic ESM import from Firebase CDN v10)
 * Uses IndexedDB persistent local cache so reads/writes survive offline restarts.
 */
export class FirestoreSyncAdapter {
  constructor() {
    this.db = null;
    this.firestoreMod = null;
    this.connected = false;
    this.unsubscribers = [];
    this.projectId = 'medika-opt';
  }

  async init(onRemoteUpdate, onStatusChange) {
    const cfg = getActiveFirebaseConfig();
    this.projectId = cfg.projectId || 'medika-opt';

    if (!hasValidFirebaseConfig(cfg)) {
      this.connected = false;
      onStatusChange?.({
        mode: 'local',
        label: 'Mode Lokal (Offline-First)',
        detail: `Siap dihubungkan ke Firebase (${this.projectId})`
      });
      return false;
    }

    try {
      const [appMod, fsMod] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js')
      ]);

      this.firestoreMod = fsMod;
      const existing = appMod.getApps().find((a) => a.name === 'medika-opt-app');
      const app = existing || appMod.initializeApp(cfg, 'medika-opt-app');

      try {
        this.db = fsMod.initializeFirestore(app, {
          localCache: fsMod.persistentLocalCache({
            tabManager: fsMod.persistentMultipleTabManager()
          })
        });
      } catch {
        this.db = fsMod.getFirestore(app);
      }

      this.connected = true;
      onStatusChange?.({
        mode: navigator.onLine ? 'cloud' : 'offline',
        label: navigator.onLine
          ? `Cloud Real-Time · ${this.projectId}`
          : `Offline Cache · ${this.projectId}`,
        detail: 'Sinkronisasi Firestore aktif dengan cadangan IndexedDB'
      });

      this.subscribeCollections(onRemoteUpdate);
      return true;
    } catch (err) {
      console.warn('Firestore tidak dapat diinisialisasi, fallback ke lokal:', err);
      this.connected = false;
      onStatusChange?.({
        mode: 'local',
        label: 'Mode Lokal (Fallback)',
        detail: 'Koneksi Firebase gagal, data tersimpan aman di perangkat'
      });
      return false;
    }
  }

  subscribeCollections(onRemoteUpdate) {
    if (!this.db || !this.firestoreMod) return;
    this.dispose();

    const { collection, onSnapshot } = this.firestoreMod;
    const collections = ['lenses', 'auditLogs', 'settings'];

    collections.forEach((colName) => {
      const unsub = onSnapshot(
        collection(this.db, colName),
        (snapshot) => {
          const items = [];
          snapshot.forEach((docSnap) => {
            items.push({ id: docSnap.id, ...docSnap.data() });
          });
          onRemoteUpdate?.(colName, items, snapshot.metadata.fromCache);
        },
        (err) => {
          console.warn(`Listener Firestore [${colName}] error:`, err);
        }
      );
      this.unsubscribers.push(unsub);
    });
  }

  async upsertDoc(colName, id, data) {
    if (!this.connected || !this.db || !this.firestoreMod) return;
    try {
      const { doc, setDoc } = this.firestoreMod;
      await setDoc(doc(this.db, colName, id), data, { merge: true });
    } catch (err) {
      console.warn(`Gagal menulis Firestore [${colName}/${id}]:`, err);
    }
  }

  async removeDoc(colName, id) {
    if (!this.connected || !this.db || !this.firestoreMod) return;
    try {
      const { doc, deleteDoc } = this.firestoreMod;
      await deleteDoc(doc(this.db, colName, id));
    } catch (err) {
      console.warn(`Gagal menghapus Firestore [${colName}/${id}]:`, err);
    }
  }

  dispose() {
    this.unsubscribers.forEach((fn) => {
      try { fn(); } catch {}
    });
    this.unsubscribers = [];
  }
}
