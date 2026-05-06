import { mkdtemp, readFile, rm } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { StateStore } from "../src/storage/state-store.js";

let tempDir: string;

beforeEach(async () => {
  tempDir = await mkdtemp(join(tmpdir(), "keycrm-state-"));
});

afterEach(async () => {
  await rm(tempDir, { recursive: true, force: true });
});

describe("StateStore", () => {
  it("serializes concurrent writes without losing state from either writer", async () => {
    const store = new StateStore(join(tempDir, "state.json"));

    await Promise.all([
      store.withStateLock(async (state, transaction) => {
        state.orderIdToKeycrmOrderId["site-order-1"] = 101;
        await delay(50);
        await transaction.save(state);
      }),
      store.withStateLock(async (state, transaction) => {
        state.orderIdToKeycrmOrderId["site-order-2"] = 102;
        await transaction.save(state);
      })
    ]);

    const state = await store.getState();
    expect(state.orderIdToKeycrmOrderId).toEqual({
      "site-order-1": 101,
      "site-order-2": 102
    });
  });

  it("writes a journal entry that can be used for incident investigation", async () => {
    const statePath = join(tempDir, "state.json");
    const store = new StateStore(statePath);

    await store.withStateLock(async (state, transaction) => {
      state.orderIdToKeycrmOrderId["site-order-1"] = 101;
      await transaction.appendJournal({
        type: "order.created",
        siteOrderId: "site-order-1",
        keycrmOrderId: 101
      });
      await transaction.save(state);
    });

    const journal = await readFile(`${statePath}.journal.jsonl`, "utf8");
    expect(journal).toContain("\"type\":\"order.created\"");
    expect(journal).toContain("\"siteOrderId\":\"site-order-1\"");
  });
});

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
