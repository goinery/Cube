export function createProjectStorage<T>(name: string, version: number) {
  function open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = indexedDB.open(name, version);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains('projects')) db.createObjectStore('projects');
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  return {
    async read(key: string): Promise<T | undefined> {
      const db = await open();
      try {
        return await new Promise<T | undefined>((resolve, reject) => {
          const transaction = db.transaction('projects');
          const request = transaction.objectStore('projects').get(key);
          transaction.oncomplete = () => resolve(request.result);
          transaction.onabort = () => reject(transaction.error);
        });
      } finally {
        db.close();
      }
    },

    async write(key: string, value: T): Promise<void> {
      const db = await open();
      try {
        await new Promise<void>((resolve, reject) => {
          const transaction = db.transaction('projects', 'readwrite');
          transaction.objectStore('projects').put(value, key);
          transaction.oncomplete = () => resolve();
          transaction.onabort = () => reject(transaction.error);
        });
      } finally {
        db.close();
      }
    },
  };
}
