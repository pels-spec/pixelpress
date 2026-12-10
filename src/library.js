const DATABASE_NAME = 'pixelpress-library';

function openLibrary() {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DATABASE_NAME, 1);
    request.onupgradeneeded = () => {
      const database = request.result;
      database.createObjectStore('files');
      const conversions = database.createObjectStore('conversions', { keyPath: 'id' });
      conversions.createIndex('originalId', 'originalId');
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function withStores(names, mode, run) {
  const database = await openLibrary();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction(names, mode);
      let result;
      transaction.oncomplete = () => resolve(result);
      transaction.onabort = () => reject(transaction.error);
      try {
        run(transaction, (value) => { result = value; });
      } catch (error) {
        transaction.abort();
        reject(error);
      }
    });
  } finally {
    database.close();
  }
}

export function saveConversion(entry, original, output) {
  return withStores(['files', 'conversions'], 'readwrite', (transaction) => {
    const files = transaction.objectStore('files');
    if (!entry.originalId) {
      files.put(output, entry.id);
      transaction.objectStore('conversions').put(entry);
      return;
    }
    const originalKey = files.getKey(entry.originalId);
    originalKey.onsuccess = () => {
      if (originalKey.result === undefined) files.put(original, entry.originalId);
      files.put(output, entry.id);
      transaction.objectStore('conversions').put(entry);
    };
  });
}

export async function listConversions() {
  const entries = await withStores(['conversions'], 'readonly', (transaction, setResult) => {
    const request = transaction.objectStore('conversions').getAll();
    request.onsuccess = () => setResult(request.result);
  });
  return entries.sort((first, second) => second.createdAt - first.createdAt);
}

export async function readLibraryFile(id) {
  const file = await withStores(['files'], 'readonly', (transaction, setResult) => {
    const request = transaction.objectStore('files').get(id);
    request.onsuccess = () => setResult(request.result);
  });
  if (!file) throw new Error('This file is no longer available.');
  return file;
}

export function deleteConversion({ id, originalId }) {
  return withStores(['files', 'conversions'], 'readwrite', (transaction) => {
    const files = transaction.objectStore('files');
    const conversions = transaction.objectStore('conversions');
    conversions.delete(id);
    files.delete(id);
    if (!originalId) return;
    const remaining = conversions.index('originalId').count(originalId);
    remaining.onsuccess = () => {
      if (remaining.result === 0) files.delete(originalId);
    };
  });
}

// Saves a video made in the editor. It has no original file, only the output.
export async function saveCreation(blob, { name, width, height, source = 'motion' }) {
  const entry = {
    id: crypto.randomUUID(), originalId: null, source, createdAt: Date.now(),
    output: { name, type: blob.type, size: blob.size, width, height },
  };
  await saveConversion(entry, null, blob);
  return entry;
}
