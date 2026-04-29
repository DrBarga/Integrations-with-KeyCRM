import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

interface IntegrationState {
  productSkuToKeycrmOfferId: Record<string, number>;
  orderIdToKeycrmOrderId: Record<string, number>;
  failedOrderIds: string[];
  lastOrderSyncAt?: string;
}

const emptyState: IntegrationState = {
  productSkuToKeycrmOfferId: {},
  orderIdToKeycrmOrderId: {},
  failedOrderIds: []
};

export class StateStore {
  constructor(private readonly filePath: string) {}

  async getState(): Promise<IntegrationState> {
    try {
      const raw = await readFile(this.filePath, "utf8");
      return { ...emptyState, ...JSON.parse(raw) } as IntegrationState;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") {
        return { ...emptyState };
      }

      throw error;
    }
  }

  async saveState(state: IntegrationState): Promise<void> {
    await mkdir(dirname(this.filePath), { recursive: true });
    await writeFile(this.filePath, `${JSON.stringify(state, null, 2)}\n`, "utf8");
  }
}
