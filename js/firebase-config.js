/**
 * Firebase Cloud Firestore Configuration — Proyek: medika-stok-lensa
 * Menggunakan Firebase Modular Web SDK v10 via CDN (tanpa npm install)
 * dengan Offline Persistence (IndexedDB) dan sinkronisasi real-time ke
 * koleksi `stok_lensa` dan `riwayat_stok`.
 */

export const firebaseConfig = {
  apiKey: 'AIzaSyB_OTS_fqRgaUrovmoMCWdFn_aZNORUSPk',
  authDomain: 'medika-stok-lensa.firebaseapp.com',
  projectId: 'medika-stok-lensa',
  storageBucket: 'medika-stok-lensa.firebasestorage.app',
  messagingSenderId: '1094241602593',
  appId: '1:1094241602593:web:be7fb4a2dc384abbf96760'
};

export const COLLECTIONS = {
  STOK: 'stok_lensa',
  RIWAYAT: 'riwayat_stok',
  HARGA: 'katalog_harga'
};

export class FirestoreSyncAdapter {
  constructor() {
    this.db = null;
    this.firestoreMod = null;
    this.connected = false;
    this.unsubscribers = [];
    this.projectId = firebaseConfig.projectId;
  }

  async init(onRemoteUpdate, onStatusChange) {
    try {
      const [appMod, fsMod] = await Promise.all([
        import('https://www.gstatic.com/firebasejs/10.12.5/firebase-app.js'),
        import('https://www.gstatic.com/firebasejs/10.12.5/firebase-firestore.js')
      ]);

      this.firestoreMod = fsMod;
      const existing = appMod.getApps().find((a) => a.name === 'medika-stok-lensa-app');
      const app = existing || appMod.initializeApp(firebaseConfig, 'medika-stok-lensa-app');

      // Aktifkan Offline Persistence berbasis IndexedDB (multi-tab safe)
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
      onStatusChange?.(
        navigator.onLine
          ? { mode: 'cloud', label: 'Online — Tersinkron' }
          : { mode: 'offline', label: 'Offline — Mode Lokal' }
      );

      this.subscribeCollections(onRemoteUpdate, onStatusChange);
      return true;
    } catch (err) {
      console.warn('Firestore offline/tidak dapat diinisialisasi, memakai mode lokal:', err);
      this.connected = false;
      onStatusChange?.({
        mode: 'offline',
        label: 'Offline — Mode Lokal'
      });
      return false;
    }
  }

  subscribeCollections(onRemoteUpdate, onStatusChange) {
    if (!this.db || !this.firestoreMod) return;
    this.dispose();

    const { collection, onSnapshot } = this.firestoreMod;
    const cols = [COLLECTIONS.STOK, COLLECTIONS.RIWAYAT, COLLECTIONS.HARGA];

    cols.forEach((colName) => {
      const unsub = onSnapshot(
        collection(this.db, colName),
        { includeMetadataChanges: true },
        (snapshot) => {
          const items = [];
          snapshot.forEach((docSnap) => {
            items.push({ id: docSnap.id, ...docSnap.data() });
          });

          if (!snapshot.metadata.fromCache && navigator.onLine) {
            onStatusChange?.({ mode: 'cloud', label: 'Online — Tersinkron' });
          } else if (!navigator.onLine) {
            onStatusChange?.({ mode: 'offline', label: 'Offline — Mode Lokal' });
          }

          onRemoteUpdate?.(colName, items, snapshot.metadata.fromCache);
        },
        (err) => {
          console.warn(`Listener Firestore [${colName}] error:`, err);
          onStatusChange?.({ mode: 'offline', label: 'Offline — Mode Lokal' });
        }
      );
      this.unsubscribers.push(unsub);
    });
  }

  async isCollectionEmpty(colName) {
    if (!this.connected || !this.db || !this.firestoreMod) return false;
    try {
      const { collection, getDocs, limit, query } = this.firestoreMod;
      const snap = await getDocs(query(collection(this.db, colName), limit(1)));
      return snap.empty;
    } catch (err) {
      console.warn(`Gagal memeriksa koleksi [${colName}]:`, err);
      return false;
    }
  }

  async batchUpsert(colName, items) {
    if (!this.connected || !this.db || !this.firestoreMod || !items?.length) return;
    const { doc, writeBatch } = this.firestoreMod;
    const CHUNK = 400; // Firestore max 500 writes per batch
    for (let i = 0; i < items.length; i += CHUNK) {
      const slice = items.slice(i, i + CHUNK);
      const batch = writeBatch(this.db);
      slice.forEach((item) => {
        if (item && item.id) {
          batch.set(doc(this.db, colName, item.id), item, { merge: true });
        }
      });
      try {
        await batch.commit();
      } catch (err) {
        console.warn(`Gagal batch commit [${colName}]:`, err);
      }
    }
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
