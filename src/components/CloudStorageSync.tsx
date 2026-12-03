import React, { useEffect, useState } from 'react';
import { useAuth } from './AuthProvider';
import { doc, getDoc, setDoc, deleteField, onSnapshot } from 'firebase/firestore';
import { db } from '../lib/firebase';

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

  useEffect(() => {
    if (!user || !dbUid) {
      setSynced(true);
      return;
    }
    setSynced(false);

    const docRef = doc(db, `users/${dbUid}/preferences/default`);

    // Perform initial upload if cloud is empty, otherwise populate localStorage
    async function initialSync() {
      try {
        const snap = await getDoc(docRef);
        if (snap.exists()) {
          const cloudData = snap.data();
          for (const key in cloudData) {
            try {
              if (key === 'pastInvoices') {
                const existingLocal = Storage.prototype.getItem.call(localStorage, 'pastInvoices');
                const merged = mergePastInvoicesArrays(existingLocal, cloudData[key]);
                if (merged !== null) {
                  try {
                    Storage.prototype.setItem.call(localStorage, 'pastInvoices', merged);
                  } catch {
                    // Fallback to compact cache if localStorage is near browser quota
                    const parsed = JSON.parse(merged);
                    const compact = Array.isArray(parsed)
                      ? parsed.map((inv: any) => ({ ...inv, logoImage: null, signatureImage: null, _compactCache: true }))
                      : parsed;
                    Storage.prototype.setItem.call(localStorage, 'pastInvoices', JSON.stringify(compact));
                  }
                }
              } else {
                Storage.prototype.setItem.call(localStorage, key, cloudData[key]);
              }
            } catch (storageErr) {
              console.warn(`Could not persist key "${key}" to localStorage:`, storageErr);
            }
          }
        } else {
          const localData: Record<string, string> = {};
          for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key && !key.startsWith('firebase:') && key !== 'pastInvoices' && key !== 'deletedInvoiceIds') {
              localData[key] = localStorage.getItem(key) || '';
            }
          }
          if (Object.keys(localData).length > 0) {
            await setDoc(docRef, localData, { merge: true });
          }
        }
      } catch (err) {
        console.error("Cloud initial sync failed:", err);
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
        let changed = false;
        for (const key in cloudData) {
          // Invoices are synced directly via users/${dbUid}/invoices collection to avoid the 1MB doc limit
          if (key === 'pastInvoices') continue;

          if (cloudData[key] !== undefined && localStorage.getItem(key) !== cloudData[key]) {
            try {
              Storage.prototype.setItem.call(localStorage, key, cloudData[key]);
              changed = true;
            } catch (storageErr) {
              console.warn(`Could not sync remote key "${key}" to localStorage:`, storageErr);
            }
            
            // Dispatch events for specific keys to trigger instant UI updates if needed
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
        
        if (changed) {
          // Trigger a generic event just in case
          window.dispatchEvent(new Event('cloudSyncUpdated'));
        }
      }
    });

    return () => unsubscribe();
  }, [user, dbUid, synced]);

  // Intercept localStorage mutations to sync up to Firebase
  useEffect(() => {
    if (!user || !dbUid || !synced) return;

    const originalSetItem = localStorage.setItem;
    const originalRemoveItem = localStorage.removeItem;

    localStorage.setItem = function(key, value) {
      originalSetItem.apply(this, arguments);
      if (typeof key === 'string' && !key.startsWith('firebase:')) {
        if (key === 'pastInvoices') {
          // Do not store monolithic pastInvoices JSON inside preferences/default (1MB Firestore doc limit).
          // Still mirror lightweight status updates (e.g. Paid/Unpaid toggled from Dashboard) to individual invoice docs.
          try {
            const parsed = JSON.parse(String(value));
            if (Array.isArray(parsed)) {
              parsed.forEach((inv: any) => {
                if (inv?.id && (inv.status === 'paid' || inv.status === 'unpaid')) {
                  setDoc(doc(db, `users/${dbUid}/invoices/${inv.id}`), { status: inv.status }, { merge: true })
                    .catch(() => {});
                }
              });
            }
          } catch {}
          return;
        }
        if (key === 'deletedInvoiceIds') return;

        setDoc(doc(db, `users/${dbUid}/preferences/default`), { [key]: value }, { merge: true })
          .catch(err => console.error("Cloud setItem sync failed", err));
      }
    };

    localStorage.removeItem = function(key) {
      originalRemoveItem.apply(this, arguments);
      if (typeof key === 'string' && !key.startsWith('firebase:') && key !== 'pastInvoices' && key !== 'deletedInvoiceIds') {
        setDoc(doc(db, `users/${dbUid}/preferences/default`), { [key]: deleteField() }, { merge: true })
          .catch(err => console.error("Cloud removeItem sync failed", err));
      }
    };

    return () => {
      localStorage.setItem = originalSetItem;
      localStorage.removeItem = originalRemoveItem;
    };
  }, [user, dbUid, synced]);

  if (!synced) {
    return <div className="min-h-screen flex items-center justify-center font-headline font-bold uppercase text-neutral-500 tracking-wider">Syncing Data...</div>;
  }

  return <>{children}</>;
}
