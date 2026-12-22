// Cabut: cards an ordinary Stellar account signs in advance. Whoever holds a card can only do what it says.
import {
  Account, Address, Asset, Contract, Keypair, Operation, TransactionBuilder, authorizeEntry, nativeToScVal, rpc, scValToNative, xdr,
} from "@stellar/stellar-sdk";

/**
 * @typedef {Keypair | { address: string, signTransaction?: (xdr: string) => Promise<string>, signAuthEntry?: (preimageXdr: string) => Promise<Uint8Array> }} Signer
 * @typedef {{ owner: string, to: string, cancel: [string, string][], exits: [string, string, unknown[]][], sweep: [string, bigint][], wait: number, guardians: string[], need: number, until: number, ticket: string, contract: string }} CardInfo
 */

export const TESTNET = {
  contract: "CCGUOKGFGLPBFHZASJIPV5AFOBXXHSJIRYXOXIR6AO54SH65YTEIX3SO", // no admin and no upgrade; printed by scripts/deploy.mjs
  rpc: "https://soroban-testnet.stellar.org",
  horizon: "https://horizon-testnet.stellar.org",
  passphrase: "Test SDF Network ; September 2015",
  // listed on every card, held or not, so tokens received later are covered too
  common: ["USDC:GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5"],
  blend: ["CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF"],
};

/** Why the contract or the network refuses a card, in the order of the contract's errors. */
export const REASONS = {
  1: ["nothing", "Nothing would move. Either the account is empty, or the receiving address cannot hold these tokens."],
  2: ["stopped", "The owner stopped this card. It will never work again."],
  3: ["not-started", "This card has to be started first, and then it waits."],
  4: ["waiting", "This card was started and is still waiting."],
  5: ["expired", "This card has expired."],
  6: ["guardians", "Not enough guardians have agreed yet."],
};
const DAY = 17280; // ledgers of 5 s
const PREFIX = "cabut1.";
const NOBODY = "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF"; // simulations need a sender, not a real one

const adr = (a) => new Address(a).toScVal();
const vec = (a) => xdr.ScVal.scvVec(a);
const u32 = (n) => xdr.ScVal.scvU32(n);
const i128 = (n) => nativeToScVal(BigInt(n), { type: "i128" });
const u64 = (n) => nativeToScVal(BigInt(n), { type: "u64" });
const sym = (s) => xdr.ScVal.scvSymbol(s);
const struct = (o) => xdr.ScVal.scvMap(Object.keys(o).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: o[k] })));
const hex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (s) => Uint8Array.from(s.match(/../g) ?? [], (x) => parseInt(x, 16));
const fromB64 = (s) => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
const toB64 = (b) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join("")).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const pipe = async (bytes, through) => new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(through)).arrayBuffer());
const addressOf = (s) => (s instanceof Keypair ? s.publicKey() : s.address);

/** A signed card as short text, safe in a link or a QR code. */
export async function encodeCard(entry) {
  return PREFIX + toB64(await pipe(fromB64(entry.toXDR("base64")), new CompressionStream("deflate-raw")));
}

/** Reads a card. Everything it returns comes from the part the owner signed. @returns {Promise<{ entry: xdr.SorobanAuthorizationEntry, info: CardInfo }>} */
export async function decodeCard(text) {
  const body = text.trim().replace(/^.*#/, "");
  if (!body.startsWith(PREFIX)) throw new Error("This is not a Cabut card.");
  let entry;
  try {
    entry = xdr.SorobanAuthorizationEntry.fromXDR(toStd(await pipe(fromB64(body.slice(PREFIX.length)), new DecompressionStream("deflate-raw"))), "base64");
  } catch {
    throw new Error("This card is damaged or incomplete.");
  }
  return { entry, info: describe(entry) };
}
const toStd = (b) => btoa(Array.from(b, (x) => String.fromCharCode(x)).join(""));

/** @returns {CardInfo} */
export function describe(entry) {
  const call = entry.rootInvocation.function.contractFn;
  if (!call || String(call.functionName) !== "run" || call.args.length !== 2) throw new Error("This is not a Cabut card.");
  const [owner, c] = call.args.map((a) => scValToNative(a));
  return {
    owner, contract: Address.fromScAddress(call.contractAddress).toString(), to: c.to, cancel: c.cancel, exits: c.exits, sweep: c.sweep,
    wait: Number(c.wait), guardians: c.guardians, need: c.need, until: c.until, ticket: hex(c.ticket),
  };
}

export class Cabut {
  constructor(network = TESTNET) {
    this.net = network;
    this.rpc = new rpc.Server(network.rpc);
  }

  /** What an account holds and what is open on it: the raw material of a card. */
  async inspect(owner) {
    const account = await this.#account(owner);
    if (!account) throw new Error("This account does not exist on this network.");
    const held = account.balances.filter((b) => b.asset_code).map((b) => `${b.asset_code}:${b.asset_issuer}`);
    const names = [...new Set(["native", ...held, ...this.net.common])];
    const tokens = (await Promise.all(names.map(async (name) => {
      const asset = name === "native" ? Asset.native() : new Asset(...name.split(":"));
      const id = asset.contractId(this.net.passphrase);
      const b = account.balances.find((x) => (name === "native" ? x.asset_type === "native" : `${x.asset_code}:${x.asset_issuer}` === name));
      // a token without a contract on the network cannot be moved by a card
      const usable = await this.read(id, "decimals").then(() => true, () => false);
      return { id, name, code: asset.isNative() ? "XLM" : asset.getCode(), balance: b?.balance ?? "0", usable, keep: 0n };
    })));
    const native = account.balances.find((b) => b.asset_type === "native");
    // XLM the network locks (0.5 per entry), XLM in open offers, and 5 more so later entries do not make the transfer fail
    const locked = (2 + account.subentry_count + account.num_sponsoring - account.num_sponsored) * 0.5 + Number(native?.selling_liabilities ?? 0) + 5;
    tokens[0].keep = BigInt(Math.ceil(locked * 1e7));
    const [approvals, lent] = await Promise.all([this.approvals(owner), Promise.all(this.net.blend.map((p) => this.#lent(p, owner)))]);
    return {
      tokens, approvals, lent: lent.filter(Boolean),
      signers: account.signers.filter((s) => s.type === "ed25519_public_key" && s.weight > 0).map((s) => ({ address: s.key, weight: s.weight })),
      threshold: Math.max(account.thresholds.med_threshold, 1),
    };
  }

  /** Reasons a receiving address would not get everything. Empty means it is ready. */
  async problems(to, tokens) {
    if (to.startsWith("C")) return []; // a contract needs no trustlines
    const account = await this.#account(to);
    if (!account) return ["This address does not exist yet. It needs a little XLM first."];
    return tokens.filter((t) => t.name !== "native" && !to.startsWith(t.name.split(":")[1]) && !account.balances.some((b) => `${b.asset_code}:${b.asset_issuer}` === t.name && b.is_authorized !== false))
      .map((t) => `It cannot hold ${t.code} yet. Add a trustline for it, or ${t.code} will stay behind.`);
  }

  /** Approvals given in the last days (as far back as the RPC server remembers) that are still open. */
  async approvals(owner) {
    const { sequence } = await this.rpc.getLatestLedger();
    const { oldestLedger } = await this.rpc.getHealth();
    const found = new Map();
    let page = { startLedger: Math.max(oldestLedger + 500, sequence - 7 * DAY) };
    const filters = [{ type: "contract", topics: [[sym("approve").toXDR("base64"), adr(owner).toXDR("base64"), "**"]] }];
    for (let i = 0; i < 20; i++) { // ponytail: 20 pages; an indexer if accounts with more approvals than that turn up
      const r = await this.#events({ ...page, filters, limit: 1000 });
      for (const e of r.events) found.set(`${e.contractId} ${scValToNative(e.topic[2])}`, 1);
      const at = Number(BigInt(r.cursor.split("-")[0]) >> 32n);
      if (at >= sequence - 1) break;
      page = { cursor: r.cursor };
    }
    const all = await Promise.all([...found.keys()].map(async (k) => {
      const [token, spender] = k.split(" ");
      return { token, spender, amount: BigInt(await this.read(token, "allowance", adr(owner), adr(spender)).catch(() => 0n)) };
    }));
    return all.filter((a) => a.amount > 0n && a.spender !== this.net.contract);
  }

  async #lent(pool, owner) {
    try {
      const p = await this.read(pool, "get_positions", adr(owner));
      const has = (m) => Object.entries(m ?? {}).filter(([, v]) => BigInt(v) > 0n).map(([k]) => Number(k));
      const [supply, collateral] = [has(p.supply), has(p.collateral)];
      if (!supply.length && !collateral.length) return null;
      const assets = await this.read(pool, "get_reserve_list");
      const all = (type) => (i) => struct({ address: adr(assets[i]), amount: i128(10n ** 18n), request_type: u32(type) }); // the pool lowers it to what is there
      return { pool, debt: has(p.liabilities).length > 0, assets: [...supply, ...collateral].map((i) => assets[i]), exit: vec([adr(pool), sym("submit"), vec([adr(owner), adr(owner), adr(owner), vec([...supply.map(all(1)), ...collateral.map(all(3))])])]) };
    } catch {
      return null; // a pool we cannot read is not worth blocking a card for
    }
  }

  /**
   * An unsigned card. Nothing is sent. `tokens`, `approvals` and `lent` come from `inspect`.
   * @param {{ owner: string, to: string, tokens: { id: string, keep?: bigint }[], approvals?: { token: string, spender: string }[], lent?: { exit: xdr.ScVal }[], waitSeconds?: number, guardians?: string[], need?: number, days?: number }} plan
   */
  async draft({ owner, to, tokens, approvals = [], lent = [], waitSeconds = 0, guardians = [], need = 0, days = 170 }) {
    guardians = [...new Set(guardians)];
    if (!tokens.length) throw new Error("Choose at least one token.");
    if (to === owner) throw new Error("The receiving address must be a different account.");
    if (need > guardians.length) throw new Error("A card cannot need more guardians than it names.");
    const [{ sequence }, max] = await Promise.all([this.rpc.getLatestLedger(), this.longestLife()]);
    const until = sequence + Math.min(days * DAY, max - 100), ticket = crypto.getRandomValues(new Uint8Array(32));
    const args = (wait, who, count) => [adr(owner), struct({
      to: adr(to), cancel: vec(approvals.map((a) => vec([adr(a.token), adr(a.spender)]))), exits: vec(lent.map((l) => l.exit)),
      sweep: vec(tokens.map((t) => vec([adr(t.id), i128(t.keep ?? 0n)]))), wait: u64(wait), guardians: vec(who.map(adr)), need: u32(count), until: u32(until), ticket: xdr.ScVal.scvBytes(ticket),
    })];
    // The network cannot rehearse a card that has to wait. So the calls inside are recorded as if it did not, and the real terms go into what the owner signs.
    const sim = await this.#simulate(this.#call("run", args(0, [], 0)));
    if (sim.error) throw new Error(this.explain(sim.error).text);
    const e = sim.result.auth[0];
    const entry = new xdr.SorobanAuthorizationEntry({
      credentials: e.credentials,
      rootInvocation: new xdr.SorobanAuthorizedInvocation({
        function: xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(new xdr.InvokeContractArgs({
          contractAddress: new Address(this.net.contract).toScAddress(), functionName: "run", args: args(waitSeconds, guardians, need),
        })),
        subInvocations: e.rootInvocation.subInvocations,
      }),
    });
    return { entry, until, signatures: [] };
  }

  /** Adds a signature. An account with two keys calls this twice, once per key. @param {Signer} signer */
  async sign(draft, signer) {
    const by = signer instanceof Keypair ? signer : async (preimage) => ({ signature: await signer.signAuthEntry(preimage.toXDR("base64")), publicKey: signer.address });
    const one = await authorizeEntry(draft.entry, by, draft.until, this.net.passphrase);
    const a = one.credentials.value, key = addressOf(signer);
    draft.signatures = [...draft.signatures.filter((s) => s.key !== key), { key, val: a.signature.value[0] }];
    // the network wants them ordered by public key
    const order = draft.signatures.map((s) => ({ ...s, raw: hex(Keypair.fromPublicKey(s.key).rawPublicKey()) })).sort((x, y) => (x.raw < y.raw ? -1 : 1));
    draft.signed = new xdr.SorobanAuthorizationEntry({
      rootInvocation: one.rootInvocation,
      credentials: xdr.SorobanCredentials[one.credentials.type](new xdr.SorobanAddressCredentials({ address: a.address, nonce: a.nonce, signatureExpirationLedger: a.signatureExpirationLedger, signature: vec(order.map((s) => s.val)) })),
    });
    return draft;
  }

  /** What sending this card right now would do, without sending it. */
  async preview({ entry, info }) {
    this.#ours(info);
    const sim = await this.#simulate(this.#run(entry));
    if (sim.error) return { ok: false, ...this.explain(sim.error) };
    return { ok: true, moved: scValToNative(sim.result.retval) };
  }

  /** Where a waiting card stands. */
  async status({ info }) {
    this.#ours(info);
    const id = [adr(info.owner), xdr.ScVal.scvBytes(unhex(info.ticket))];
    const [state, agreed, now] = await Promise.all([
      this.read(info.contract, "state", ...id), info.guardians.length ? this.read(info.contract, "agreed", ...id, vec(info.guardians.map(adr))) : [], this.rpc.getLatestLedger(),
    ]);
    const started = state?.[0] === "Started" ? Number(state[1]) : null;
    return { stopped: state?.[0] === "Stopped", started, readyAt: started === null ? null : started + info.wait, agreed, daysLeft: Math.floor((info.until - now.sequence) / DAY) };
  }

  /** @param {Signer} payer pays the fee; it needs no right over the card */
  run({ entry, info }, payer) { this.#ours(info); return this.#send(this.#run(entry), payer); }
  start({ info }, payer) { return this.#send(this.#call("start", [adr(info.owner), xdr.ScVal.scvBytes(unhex(info.ticket))]), payer); }
  stop({ owner, ticket }, ownerSigner) { return this.#send(this.#call("stop", [adr(owner), xdr.ScVal.scvBytes(unhex(ticket))]), ownerSigner); }
  agree({ info }, guardian) { return this.#send(this.#call("agree", [adr(addressOf(guardian)), adr(info.owner), xdr.ScVal.scvBytes(unhex(info.ticket))]), guardian); }

  /** Cards of this owner that were started, stopped or used lately, newest first. */
  async activity(owner) {
    const { oldestLedger, latestLedger } = await this.rpc.getHealth(), out = [];
    let page = { startLedger: Math.max(oldestLedger + 500, latestLedger - 7 * DAY) };
    const filters = [{ type: "contract", contractIds: [this.net.contract], topics: [["*", adr(owner).toXDR("base64")]] }];
    for (let i = 0; i < 20; i++) {
      const r = await this.#events({ ...page, filters, limit: 100 });
      for (const e of r.events) { const d = scValToNative(e.value); out.push({ what: scValToNative(e.topic[0]), at: e.ledgerClosedAt, tx: e.txHash, ticket: d.ticket && hex(d.ticket), to: d.to }); }
      if (Number(BigInt(r.cursor.split("-")[0]) >> 32n) >= latestLedger - 1) break;
      page = { cursor: r.cursor };
    }
    return out.reverse();
  }

  /** The longest a signature can live on this network, in ledgers. */
  async longestLife() {
    const key = xdr.LedgerKey.configSetting(new xdr.LedgerKeyConfigSetting({ configSettingId: xdr.ConfigSettingId.configSettingStateArchival }));
    const r = await (await fetch(this.net.rpc, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getLedgerEntries", params: { keys: [key.toXDR("base64")] } }) })).json();
    return new DataView(fromB64(r.result.entries[0].xdr).buffer).getUint32(8); // entry type, setting id, then max_entry_ttl
  }

  async read(contract, method, ...args) {
    const sim = await this.#simulate(new Contract(contract).call(method, ...args));
    if (sim.error) throw new Error(sim.error);
    return scValToNative(sim.result.retval);
  }

  /** Turns a network error into something a person can act on. */
  explain(error) {
    const code = String(error).match(/Error\(Contract, #(\d+)\)/)?.[1];
    if (REASONS[code]) return { reason: REASONS[code][0], text: REASONS[code][1] };
    if (/Error\(Auth, ExistingValue\)/.test(error)) return { reason: "used", text: "This card was already used. Each card works once." };
    if (/Error\(Auth, /.test(error)) return { reason: "signature", text: "The network does not accept this card's signature. It may have expired, been changed, or need a second key." };
    return { reason: "unknown", text: String(error).split("\n")[0] };
  }

  // the public RPC is several servers that do not all remember the same ledgers, so one refusal is not an answer
  async #events(request) {
    for (let left = 3; ; left--) {
      try { return await this.rpc.getEvents(request); } catch (e) { if (left === 0) throw new Error(`The network did not list events: ${e.message ?? JSON.stringify(e)}`); }
      await new Promise((r) => setTimeout(r, 700));
    }
  }

  #ours(info) { if (info.contract !== this.net.contract) throw new Error("This card belongs to another contract, so this site will not send it."); }
  #call(fn, args, auth) { return Operation.invokeContractFunction({ contract: this.net.contract, function: fn, args, auth }); }
  #run(entry) { return this.#call("run", entry.rootInvocation.function.contractFn.args, [entry]); }
  #simulate(op) { return this.rpc.simulateTransaction(this.#tx(new Account(NOBODY, "0"), op)); }
  #tx(source, op) { return new TransactionBuilder(source, { fee: "1000000", networkPassphrase: this.net.passphrase }).setTimeout(120).addOperation(op).build(); }
  async #account(id) { const r = await fetch(`${this.net.horizon}/accounts/${id}`); return r.ok ? r.json() : null; }

  async #send(op, payer) {
    let t = this.#tx(await this.rpc.getAccount(addressOf(payer)), op);
    try { t = await this.rpc.prepareTransaction(t); } catch (e) { throw Object.assign(new Error(this.explain(e.message).text), this.explain(e.message)); }
    if (payer instanceof Keypair) t.sign(payer);
    else t = TransactionBuilder.fromXDR(await payer.signTransaction(t.toXDR()), this.net.passphrase);
    const sent = await this.rpc.sendTransaction(t);
    if (sent.status === "ERROR") throw new Error("The network refused the transaction. Try again.");
    const done = await this.rpc.pollTransaction(sent.hash, { attempts: 40 });
    if (done.status !== "SUCCESS") throw new Error(`The transaction did not go through (${done.status}): ${sent.hash}`);
    return { hash: sent.hash, value: done.returnValue ? scValToNative(done.returnValue) : null };
  }
}
