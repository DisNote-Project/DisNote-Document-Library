import type { WorkbookStateRepository, WorkbookStoreState } from "./persistence.js";
import type { WorkbookDraft, WorkbookDraftStore } from "./session.js";

const STORE_NAME = "workbooks";
/** IndexedDB read/write comparison runs inside one transaction, including across tabs. */
export class IndexedDBWorkbookStateRepository implements WorkbookStateRepository {
  constructor(private readonly databaseName = "disnote-sheets-v1", private readonly factory: IDBFactory = indexedDB) {}
  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => { const request = this.factory.open(this.databaseName, 1); request.onupgradeneeded = () => request.result.createObjectStore(STORE_NAME, { keyPath: "id" }); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
  }
  async read(id: string): Promise<WorkbookStoreState | null> {
    const database = await this.open();
    return new Promise((resolve, reject) => { const transaction = database.transaction(STORE_NAME), request = transaction.objectStore(STORE_NAME).get(id); transaction.oncomplete = () => { database.close(); resolve(request.result as WorkbookStoreState | undefined ?? null); }; transaction.onerror = () => { database.close(); reject(transaction.error); }; transaction.onabort = transaction.onerror; });
  }
  async write(state: WorkbookStoreState, expectedRevision: number | null): Promise<boolean> {
    const database = await this.open();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(STORE_NAME, "readwrite"), store = transaction.objectStore(STORE_NAME), request = store.get(state.id); let applied = false;
      request.onsuccess = () => { const current = request.result as WorkbookStoreState | undefined; if (expectedRevision === null ? !current : current?.revision === expectedRevision) { store.put(structuredClone(state)); applied = true; } };
      transaction.oncomplete = () => { database.close(); resolve(applied); }; transaction.onerror = () => { database.close(); reject(transaction.error); }; transaction.onabort = transaction.onerror;
    });
  }
}

/** The host supplies an account/tenant namespace and clears it on sign-out. */
export class BrowserWorkbookDraftStore implements WorkbookDraftStore {
  constructor(private readonly namespace: string, private readonly storage: Storage = localStorage) { if (!namespace) throw new Error("spreadsheet-invalid-draft-namespace"); }
  private key(id: string): string { return `disnote-sheets-draft:${encodeURIComponent(this.namespace)}:${encodeURIComponent(id)}`; }
  async read(id: string): Promise<WorkbookDraft | null> { const value = this.storage.getItem(this.key(id)); return value ? JSON.parse(value) as WorkbookDraft : null; }
  async write(id: string, draft: WorkbookDraft): Promise<void> { this.storage.setItem(this.key(id), JSON.stringify(draft)); }
  async clear(id: string): Promise<void> { this.storage.removeItem(this.key(id)); }
}
