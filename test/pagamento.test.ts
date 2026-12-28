import { describe, it, expect, afterEach } from "vitest";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { RateioService } from "../src/service";
import { JsonStore, type DB } from "../src/store";
import type { Escrow } from "../src/escrow";

const dirs: string[] = [];
afterEach(() => { while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true }); });

class FakeEscrow implements Escrow {
  deposits: [string, number][] = [];
  refunds: number[] = [];
  failDeposits = 0;
  onDeposit?: () => Promise<void>; // o que acontece no grupo enquanto a devnet responde
  async deposit(rateioId: string, cents: number) {
    if (this.failDeposits > 0) { this.failDeposits--; throw new Error("rede fora"); }
    this.deposits.push([rateioId, cents]);
    await this.onDeposit?.();
    return "dep";
  }
  async release() { return "rel"; }
  async refund(_id: string, _to: string, cents: number) { this.refunds.push(cents); return "ref"; }
  total() { return this.deposits.reduce((s, [, c]) => s + c, 0); }
}

const setup = () => {
  const dir = mkdtempSync(join(tmpdir(), "cphix-pag-"));
  dirs.push(dir);
  const db = new JsonStore<DB>(join(dir, "db.json"), { rateios: [], wallets: {} });
  const escrow = new FakeEscrow();
  let clock = 1_000_000;
  const svc = new RateioService(db, escrow, undefined, () => clock);
  return { escrow, svc, advance: (ms: number) => { clock += ms; } };
};

describe("rateio sem número de pessoas", () => {
  it("o cofre nunca recebe mais que o total, mesmo com alguém entrando depois", async () => {
    const { escrow, svc } = setup();
    svc.create("g1", "u1", "Ana", "120 churrasco");
    svc.join("g1", "u2", "Bia");
    await svc.simulatePix("g1", "u1");
    expect(svc.join("g1", "u3", "Caio")).toEqual({ ok: false, error: "Este rateio já está completo." });
    const res = await svc.simulatePix("g1", "u2");
    expect(res.ok && res.releaseUrl).toBeTruthy();
    expect(escrow.total()).toBe(12000);
  });

  it("não libera para o próprio responsável quando ninguém mais entrou", async () => {
    const { escrow, svc } = setup();
    svc.create("g1", "u1", "Ana", "120 churrasco");
    const res = await svc.simulatePix("g1", "u1");
    expect(res.ok).toBe(false);
    expect(escrow.deposits).toEqual([]);
  });

  it("se o primeiro depósito falhar, o grupo continua aberto para novas pessoas", async () => {
    const { escrow, svc } = setup();
    svc.create("g1", "u1", "Ana", "120 churrasco");
    svc.join("g1", "u2", "Bia");
    escrow.failDeposits = 1;
    await expect(svc.simulatePix("g1", "u1")).rejects.toThrow("rede fora");
    expect(svc.join("g1", "u3", "Caio").ok).toBe(true);
  });

  it("dá para cancelar depois de um pagamento, devolvendo o valor pago", async () => {
    const { escrow, svc } = setup();
    svc.create("g1", "u1", "Ana", "120 churrasco");
    svc.join("g1", "u2", "Bia");
    await svc.simulatePix("g1", "u2");
    const res = await svc.cancel("g1", "u1");
    expect(res.ok && res.refunded).toBe(1);
    expect(escrow.refunds).toEqual([6000]);
  });
});

describe("pagamento em andamento quando o prazo acaba", () => {
  it("um /rateio novo não apaga o rateio que está recebendo um depósito", async () => {
    const { escrow, svc, advance } = setup();
    svc.create("g1", "u1", "Ana", "120 churrasco 2 1m");
    svc.join("g1", "u2", "Bia");
    let second: ReturnType<RateioService["create"]> | undefined;
    escrow.onDeposit = async () => {
      advance(120_000);
      second = svc.create("g1", "u2", "Bia", "50 pizza 2");
    };
    const res = await svc.simulatePix("g1", "u2");
    expect(second).toEqual({ ok: false, error: "Já existe um rateio aberto neste chat." });
    expect(res.ok && res.rateio.description).toBe("churrasco");
    expect(res.ok && res.rateio.participants.find((p) => p.userId === "u2")?.paid).toBe(true);
  });
});
