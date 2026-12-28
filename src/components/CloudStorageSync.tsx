import React, { useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthProvider';
import { collection, doc, getDoc, getDocs, setDoc, deleteField, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';
import {
  MAX_FIRESTORE_DOC_BYTES,
  estimateFirestoreDocBytes,
  syncInvoicesCacheSafe,
} from '../utils/firestoreSize';

const ALLOWED_PREF_KEYS = new Set([
  'brandName',
  'brandColor',
  'dashboardCurrency',
  'app_currency',
  'myEmbedUrl',
  'invoiceLogoData',
  'invoiceTermsData',
  'invoiceThemeData',
  'invoiceTypographyData',
  'invoiceItemsData',
  'invoiceLogoLocked',
  'invoiceTermsLocked',
  'invoiceThemeLocked',
  'invoiceTypographyLocked',
  'invoiceItemsLocked',
  'clientsFormSchema',
  'clientsTableColumns',
  'clientsTableLocked',
  'agreementLogo',
  'agreementTheme',
  'agreementTypography',
  'agreementThemeLocked',
  'agreementContentLocked',
  'defaultAgreementContent',
  'agreementSignaturesLocked',
  'agreementProviderSig',
  'defaultProviderName',
]);

const LEGACY_PRUNE_KEYS = new Set([
  'deletedInvoiceIds',
  'viewInvoiceId',
  'viewAgreementId',
  'lastImportBatchId',
  'marian_coaching_auth_active',
  'defaultProviderSig',
]);

const isAllowedPrefKey = (key: string): boolean => {
  return Boolean(key) && ALLOWED_PREF_KEYS.has(key);
};

const shouldPruneLegacyPrefKey = (key: string): boolean => {
  if (!key || ALLOWED_PREF_KEYS.has(key) || key === 'pastInvoices') return false;
  if (key.startsWith('firestore_') || key.startsWith('firebase:') || key.startsWith('firebase_')) return true;
  if (LEGACY_PRUNE_KEYS.has(key)) return true;
  if (/^agreement_.*_status$/.test(key)) return true;
  if (key.startsWith('temp_') || key.startsWith('cache_') || key.startsWith('calendar_last_auto_sync_')) return true;
  return false;
};

const mergePastInvoicesArrays = (localJson: string | null, cloudJson: string | null): string | null => {
  if (!cloudJson) return localJson;
  if (!localJson) return cloudJson;
  try {
    const localArr = JSON.parse(localJson);
    const cloudArr = JSON.parse(cloudJson);
    if (!Array.isArray(localArr)) return cloudJson;
    if (!Array.isArray(cloudArr)) return localJson;

    let deletedIds = new Set<string>();
    try {
      const delRaw = Storage.prototype.getItem.call(localStorage, 'deletedInvoiceIds');
      if (delRaw) deletedIds = new Set(JSON.parse(delRaw));
    } catch {}

    const map = new Map<string, any>();
    for (const inv of cloudArr) {
      if (inv?.id && !deletedIds.has(inv.id)) {
        map.set(inv.id, inv);
      }
    }
    for (const inv of localArr) {
      if (inv?.id && !deletedIds.has(inv.id)) {
        const existing = map.get(inv.id);
        if (!existing) {
          map.set(inv.id, inv);
        } else if (!inv._compactCache) {
          const existingTime = Number(existing.updatedAt || existing.createdAt || 0);
          const localTime = Number(inv.updatedAt || inv.createdAt || 0);
          if (localTime >= existingTime) {
            map.set(inv.id, inv);
          }
        }
      }
    }
    return JSON.stringify(Array.from(map.values()));
  } catch {
    return localJson || cloudJson;
  }
};

export function CloudStorageSync({ children }: { children: React.ReactNode }) {
  const { user, dbUid } = useAuth();
  const [synced, setSynced] = useState(false);
  const currentCloudPrefsRef = useRef<Record<string, any>>({});

  useEffect(() => {
    if (!user || !dbUid) {
      currentCloudPrefsRef.current = {};
      setSynced(true);
      return;
    }
    setSynced(false);

    const docRef = doc(db, `users/${dbUid}/preferences/default`);

    // Perform initial upload if cloud is empty, otherwise populate localStorage & safely migrate/prune bloat
    async function initialSync() {
      try {
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const cloudData = snap.data();
          const nextCloudPrefs: Record<string, any> = {};
          const pruneUpdates: Record<string, any> = {};
          let legacyPastInvoicesJson: string | null = null;

          for (const key in cloudData) {
            if (key === 'pastInvoices') {
              legacyPastInvoicesJson = cloudData[key];
              try {
                const existingLocal = Storage.prototype.getItem.call(localStorage, 'pastInvoices');
                const merged = mergePastInvoicesArrays(existingLocal, cloudData[key]);
                if (merged !== null) {
                  const parsed = JSON.parse(merged);
                  if (Array.isArray(parsed)) {
                    syncInvoicesCacheSafe(parsed);
                  }
                }
              } catch (storageErr) {
                console.warn('Could not persist legacy pastInvoices to localStorage:', storageErr);
              }
              continue;
            }

            if (!isAllowedPrefKey(key)) {
              if (shouldPruneLegacyPrefKey(key)) {
                pruneUpdates[key] = deleteField();
              }
              continue;
            }

            nextCloudPrefs[key] = cloudData[key];
            try {
              Storage.prototype.setItem.call(localStorage, key, cloudData[key]);
            } catch (storageErr) {
              console.warn(`Could not persist key "${key}" to localStorage:`, storageErr);
            }
          }

          currentCloudPrefsRef.current = nextCloudPrefs;

          // Safely migrate any unmigrated legacy invoices out of preferences/default into individual docs
          if (typeof legacyPastInvoicesJson === 'string' && legacyPastInvoicesJson.trim()) {
            try {
              const legacyParsed = JSON.parse(legacyPastInvoicesJson);
              if (Array.isArray(legacyParsed)) {
                let deletedIds = new Set<string>();
                try {
                  const delRaw = Storage.prototype.getItem.call(localStorage, 'deletedInvoiceIds');
                  if (delRaw) deletedIds = new Set(JSON.parse(delRaw));
                } catch {}

                const existingSnap = await getDocs(collection(db, `users/${dbUid}/invoices`));
                const existingIds = new Set(existingSnap.docs.map((d) => d.id));

                let allMigrated = true;
                for (const rawInv of legacyParsed) {
                  if (!rawInv?.id || deletedIds.has(rawInv.id) || existingIds.has(rawInv.id)) {
                    continue;
                  }
                  try {
                    const cleanInv = { ...rawInv };
                    delete cleanInv._compactCache;
                    if (estimateFirestoreDocBytes(cleanInv) <= MAX_FIRESTORE_DOC_BYTES) {
                      await setDoc(doc(db, `users/${dbUid}/invoices/${rawInv.id}`), cleanInv);
                      existingIds.add(rawInv.id);
                    } else {
                      allMigrated = false;
                    }
                  } catch (migrateErr) {
                    allMigrated = false;
                    console.warn(`Failed migrating legacy invoice ${rawInv?.id}:`, migrateErr);
                  }
                }

                // Only delete legacy pastInvoices field from preferences/default once all valid records are safely migrated
                if (allMigrated) {
                  pruneUpdates.pastInvoices = deleteField();
                }
              }
            } catch (parseErr) {
              console.warn('Could not parse legacy pastInvoices during migration:', parseErr);
            }
          }

          if (Object.keys(pruneUpdates).length > 0) {
            setDoc(docRef, pruneUpdates, { merge: true }).catch((err) =>
              console.warn('Could not prune temporary cache keys from preferences/default:', err)
            );
          }
        } else {
          const localData: Record<string, string> = {};
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && isAllowedPrefKey(key)) {
              const val = Storage.prototype.getItem.call(localStorage, key) || '';
              const candidate = { ...localData, [key]: val };
              if (estimateFirestoreDocBytes(candidate) <= MAX_FIRESTORE_DOC_BYTES) {
                localData[key] = val;
              } else {
                console.warn(`Skipping oversized key "${key}" during initial preferences upload to stay under 1MB.`);
              }
            }
          }
          currentCloudPrefsRef.current = { ...localData };
          if (Object.keys(localData).length > 0) {
            await setDoc(docRef, localData, { merge: true });
          }
        }
      } catch (err) {
        console.error('Cloud initial sync failed:', err);
      } finally {
        setSynced(true);
      }
    }

    initialSync();
  }, [user, dbUid]);

  // Listen to remote changes
  useEffect(() => {
    if (!user || !dbUid || !synced) return;

    const docRef = doc(db, `users/${dbUid}/preferences/default`);
    const unsubscribe = onSnapshot(docRef, (snap) => {
      if (snap.exists()) {
        const cloudData = snap.data();
        const nextCloudPrefs: Record<string, any> = {};
        let changed = false;

        for (const key in cloudData) {
          if (!isAllowedPrefKey(key)) continue;
          nextCloudPrefs[key] = cloudData[key];

          if (cloudData[key] !== undefined && Storage.prototype.getItem.call(localStorage, key) !== cloudData[key]) {
            try {
              Storage.prototype.setItem.call(localStorage, key, cloudData[key]);
              changed = true;
            } catch (storageErr) {
              console.warn(`Could not sync remote key "${key}" to localStorage:`, storageErr);
            }

            if (key === 'brandName') {
              window.dispatchEvent(new Event('brandNameChange'));
            }
            if (key === 'brandColor') {
              window.dispatchEvent(new Event('brandColorChange'));
            }
            if (key === 'agreementLogo') {
              window.dispatchEvent(new Event('agreementLogoChange'));
            }
          }
        }

        currentCloudPrefsRef.current = nextCloudPrefs;

        if (changed) {
          window.dispatchEvent(new Event('cloudSyncUpdated'));
        }
      }
    });

    return () => unsubscribe();
  }, [user, dbUid, synced]);

  // Intercept localStorage mutations to sync up to Firebase (excluding bloat & temporary keys)
  useEffect(() => {
    if (!user || !dbUid || !synced) return;

    const originalSetItem = localStorage.setItem;
    const originalRemoveItem = localStorage.removeItem;

    const pendingWrites = new Map<string, any>();
    let flushTimer: ReturnType<typeof setTimeout> | null = null;

    const flushPendingWrites = () => {
      if (flushTimer) {
        clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (pendingWrites.size === 0) return;
      const batch: Record<string, any> = {};
      pendingWrites.forEach((val, k) => {
        batch[k] = val;
      });
      pendingWrites.clear();
      setDoc(doc(db, `users/${dbUid}/preferences/default`), batch, { merge: true }).catch((err) =>
        console.error('Cloud preference batch sync failed', err)
      );
    };

    const scheduleFlush = () => {
      if (flushTimer) clearTimeout(flushTimer);
      flushTimer = setTimeout(flushPendingWrites, 800);
    };

    localStorage.setItem = function (key, value) {
      try {
        originalSetItem.apply(this, arguments as any);
      } catch (storageErr) {
        console.warn(`localStorage setItem quota warning for "${key}":`, storageErr);
      }

      if (typeof key === 'string' && isAllowedPrefKey(key)) {
        if (currentCloudPrefsRef.current[key] === value) {
          return;
        }
        const projected = { ...currentCloudPrefsRef.current, [key]: value };
        const bytes = estimateFirestoreDocBytes(projected);
        if (bytes > MAX_FIRESTORE_DOC_BYTES) {
          console.error(
            `Skipped syncing preference "${key}" to cloud: preferences document would reach ${Math.round(bytes / 1024)}KB (1MB Firestore limit).`
          );
          return;
        }
        currentCloudPrefsRef.current = projected;
        pendingWrites.set(key, value);
        scheduleFlush();
      }
    };

    localStorage.removeItem = function (key) {
      try {
        originalRemoveItem.apply(this, arguments as any);
      } catch {}
      if (typeof key === 'string' && isAllowedPrefKey(key)) {
        if (!(key in currentCloudPrefsRef.current) && !pendingWrites.has(key)) {
          return;
        }
        const next = { ...currentCloudPrefsRef.current };
        delete next[key];
        currentCloudPrefsRef.current = next;
        pendingWrites.set(key, deleteField());
        scheduleFlush();
      }
    };

    return () => {
      flushPendingWrites();
      localStorage.setItem = originalSetItem;
      localStorage.removeItem = originalRemoveItem;
    };
  }, [user, dbUid, synced]);

  if (!synced) {
    return (
      <div className="min-h-screen flex items-center justify-center font-headline font-bold uppercase text-neutral-500 tracking-wider">
        Syncing Data...
      </div>
    );
  }

  return <>{children}</>;
}
