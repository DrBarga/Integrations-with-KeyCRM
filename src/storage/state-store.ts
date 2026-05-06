import { appendFile, copyFile, mkdir, open, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { dirname } from "node:path";

export interface FailedOrderRecord {
  orderId: string;
  attempts: number;
  failedAt: string;
  lastError?: string;
}

export interface IntegrationState {
  productSkuToKeycrmOfferId: Record<string, number>;
  orderIdToKeycrmOrderId: Record<string, number>;
  failedOrderIds: string[];
  failedOrders: Record<string, FailedOrderRecord>;
  lastOrderSyncAt?: string;
}

export interface StateJournalEntry {
  type: string;
  at?: string;
  siteOrderId?: string;
  keycrmOrderId?: number;
  details?: Record<string, unknown>;
}

export interface StateTransaction {
  save(state: IntegrationState): Promise<void>;
  appendJournal(entry: StateJournalEntry): Promise<void>;
}

const emptyState: IntegrationState = {
  productSkuToKeycrmOfferId: {},
  orderIdToKeycrmOrderId: {},
  failedOrderIds: [],
  failedOrders: {}
};

const lockRetryMs = 120;
const lockTimeoutMs = 30000;
const staleLockMs = 120000;

export class StateStore {
  private readonly lockPath: string;
  private readonly backupPath: string;
  private readonly journalPath: string;

  constructor(private readonly filePath: string) {
    this.lockPath = `${filePath}.lock`;
    this.backupPath = `${filePath}.bak`;
    this.journalPath = `${filePath}.journal.jsonl`;
  }

  async getState(): Promise<IntegrationState> {
    return this.withStateLock(async (state) => state);
  }

  async saveState(state: IntegrationState): Promise<void> {
    await this.withStateLock(async (_current, transaction) => {
      await transaction.save(state);
    });
  }

  async withStateLock<T>(work: (state: IntegrationState, transaction: StateTransaction) => Promise<T>): Promise<T> {
    const lock = await this.acquireLock();

    try {
      const state = await this.readStateUnlocked();
      const transaction: StateTransaction = {
        save: (nextState) => this.writeStateUnlocked(nextState),
        appendJournal: (entry) => this.appendJournalUnlocked(entry)
      };

      return await work(state, transaction);
    } finally {
      await this.releaseLock(lock);
    }
  }

  private async readStateUnlocked(): Promise<IntegrationState> {
    try {
      return normalizeState(JSON.parse(await readFile(this.filePath, "utf8")));
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code === "ENOENT") {
        return { ...emptyState };
      }

      if (error instanceof SyntaxError) {
        await this.preserveCorruptState();
        return this.readBackupState();
      }

      throw error;
    }
  }

  private async readBackupState(): Promise<IntegrationState> {
    try {
      return normalizeState(JSON.parse(await readFile(this.backupPath, "utf8")));
    } catch {
      return { ...emptyState };
    }
  }

  private async writeStateUnlocked(state: IntegrationState): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const normalized = normalizeState(state);
    const tmpPath = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;

    try {
      await copyFile(this.filePath, this.backupPath);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }

    await writeFile(tmpPath, `${JSON.stringify(normalized, null, 2)}\n`, "utf8");
    await rename(tmpPath, this.filePath);
  }

  private async appendJournalUnlocked(entry: StateJournalEntry): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await appendFile(
      this.journalPath,
      `${JSON.stringify({ ...entry, at: entry.at ?? new Date().toISOString() })}\n`,
      "utf8"
    );
  }

  private async preserveCorruptState(): Promise<void> {
    const corruptPath = `${this.filePath}.corrupt-${Date.now()}`;

    try {
      await copyFile(this.filePath, corruptPath);
    } catch {
      // If the corrupt file disappears between read and copy, the backup is still the next best source.
    }
  }

  private async acquireLock(): Promise<FileHandle> {
    await mkdir(dirname(this.filePath), { recursive: true });
    const startedAt = Date.now();

    while (true) {
      try {
        const handle = await open(this.lockPath, "wx");
        await handle.writeFile(JSON.stringify({ pid: process.pid, createdAt: new Date().toISOString() }), "utf8");
        return handle;
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") {
          throw error;
        }

        await this.removeStaleLock();

        if (Date.now() - startedAt > lockTimeoutMs) {
          throw new Error(`Timed out waiting for state lock: ${this.lockPath}`);
        }

        await delay(lockRetryMs);
      }
    }
  }

  private async removeStaleLock(): Promise<void> {
    try {
      const stats = await stat(this.lockPath);
      if (Date.now() - stats.mtimeMs > staleLockMs) {
        await rm(this.lockPath, { force: true });
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
        throw error;
      }
    }
  }

  private async releaseLock(lock: FileHandle): Promise<void> {
    await lock.close();
    await rm(this.lockPath, { force: true });
  }
}

function normalizeState(raw: Partial<IntegrationState>): IntegrationState {
  const failedOrderIds = Array.isArray(raw.failedOrderIds) ? raw.failedOrderIds : [];
  const failedOrders = raw.failedOrders ?? {};

  for (const orderId of failedOrderIds) {
    failedOrders[orderId] ??= {
      orderId,
      attempts: 0,
      failedAt: new Date(0).toISOString()
    };
  }

  return {
    productSkuToKeycrmOfferId: raw.productSkuToKeycrmOfferId ?? {},
    orderIdToKeycrmOrderId: raw.orderIdToKeycrmOrderId ?? {},
    failedOrderIds: [...new Set([...failedOrderIds, ...Object.keys(failedOrders)])].sort(),
    failedOrders,
    lastOrderSyncAt: raw.lastOrderSyncAt
  };
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
