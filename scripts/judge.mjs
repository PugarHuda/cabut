// `npm run judge`: every claim in the README, on testnet, with fresh accounts, in about a minute. Any failed check exits with 1.
import { Asset, Horizon, Keypair, Operation, TransactionBuilder } from "@stellar/stellar-sdk";
import assert from "node:assert/strict";
import { Cabut, TESTNET, decodeCard, encodeCard } from "../sdk/index.js";

const cabut = new Cabut(), horizon = new Horizon.Server(TESTNET.horizon), tx = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`, XLM = Asset.native().contractId(TESTNET.passphrase);
const people = async (n) => { const k = Array.from({ length: n }, () => Keypair.random()); await Promise.all(k.map(async (x) => { for (let i = 0; i < 4; i++) if ((await fetch(`https://friendbot.stellar.org?addr=${x.publicKey()}`)).ok) return; throw new Error("friendbot is busy, try again"); })); return k; };
const classic = async (k, ...ops) => { const b = new TransactionBuilder(await horizon.loadAccount(k.publicKey()), { fee: "10000", networkPassphrase: TESTNET.passphrase }).setTimeout(60); ops.forEach((o) => b.addOperation(o)); const t = b.build(); t.sign(k); return horizon.submitTransaction(t); };
const contractCall = (op, k) => cabut.rpc.getAccount(k.publicKey()).then(async (a) => { const t = await cabut.rpc.prepareTransaction(new TransactionBuilder(a, { fee: "1000000", networkPassphrase: TESTNET.passphrase }).setTimeout(60).addOperation(op).build()); t.sign(k); const { hash } = await cabut.rpc.sendTransaction(t); assert.equal((await cabut.rpc.pollTransaction(hash, { attempts: 40 })).status, "SUCCESS"); return hash; });
const make = async (owner, plan, ...keys) => { const d = await cabut.draft({ owner: owner.publicKey(), ...plan }); for (const k of keys.length ? keys : [owner]) await cabut.sign(d, k); const text = await encodeCard(d.signed); return { text, ...(await decodeCard(text)) }; };
const refused = async (card, reason) => assert.equal((await cabut.preview(card)).reason, reason);
const xlm = async (k) => Number((await horizon.loadAccount(k.publicKey())).balances.find((b) => b.asset_type === "native").balance);
const pause = (s) => new Promise((r) => setTimeout(r, s * 1000));
const all = (a) => a.tokens.filter((t) => t.usable);

const stories = {
  async "A lost phone: a stranger sends the card"(say) {
    const [owner, safe, stranger, issuer, app] = await people(5), usd = new Asset("USDT", issuer.publicKey()), id = usd.contractId(TESTNET.passphrase);
    await Promise.all([classic(owner, Operation.changeTrust({ asset: usd })), contractCall(Operation.createStellarAssetContract({ asset: usd }), stranger)]);
    assert.equal((await cabut.problems(safe.publicKey(), [{ name: `USDT:${issuer.publicKey()}`, code: "USDT" }])).length, 1); say("warns that the safe address cannot hold the token yet");
    await Promise.all([classic(safe, Operation.changeTrust({ asset: usd })), classic(issuer, Operation.payment({ destination: owner.publicKey(), asset: usd, amount: "100" }))]);
    const { Address, nativeToScVal, xdr } = await import("@stellar/stellar-sdk"), a = (k) => new Address(k.publicKey()).toScVal(), until = (await cabut.rpc.getLatestLedger()).sequence + 50000;
    await contractCall(Operation.invokeContractFunction({ contract: id, function: "approve", args: [a(owner), a(app), nativeToScVal(800000000n, { type: "i128" }), xdr.ScVal.scvU32(until)] }), owner);
    let has = await cabut.inspect(owner.publicKey());
    for (let i = 0; i < 5 && !has.approvals.length; i++) { await pause(2); has = await cabut.inspect(owner.publicKey()); }
    assert.equal(has.approvals.length, 1); say("finds the approval left open to an app");
    const card = await make(owner, { to: safe.publicKey(), tokens: all(has), approvals: has.approvals });
    say(`card signed, nothing sent; ${card.text.length} characters`);
    await classic(issuer, Operation.payment({ destination: owner.publicKey(), asset: usd, amount: "400" })); // life goes on after signing
    const bent = await decodeCard(card.text), arg = bent.entry.rootInvocation.function.contractFn.args[1].value.find((e) => String(e.key.value) === "to"); arg.val = a(stranger);
    await refused(bent, "signature"); say("the same card with a thief's address is refused");
    const r = await cabut.run(card, stranger); say(`a stranger sends it and pays the fee: ${tx(r.hash)}`);
    assert.equal(await cabut.read(id, "balance", a(safe)), 5000000000n); assert.equal(await cabut.read(id, "allowance", a(owner), a(app)), 0n); say("all 500 arrived, including 400 received after signing; the approval is closed");
    await refused(card, "used"); say("a second use is refused");
  },
  async "An heir: start, wait, and an owner who is still alive"(say) {
    const [owner, heir] = await people(2), has = await cabut.inspect(owner.publicKey()), plan = { to: heir.publicKey(), tokens: all(has), waitSeconds: 20 };
    const [a, b] = await Promise.all([make(owner, plan), make(owner, plan)]);
    await refused(a, "not-started"); await cabut.start(a, heir); await refused(a, "waiting"); say("it cannot be used before it is started, nor while it waits");
    await cabut.start(b, heir); await cabut.stop(b.info, owner); await pause(20); await refused(b, "stopped"); say("the owner stops the second card; it stays dead after the wait");
    const r = await cabut.run(a, heir); assert.ok((await xlm(owner)) < 10); say(`after the wait the first card works: ${tx(r.hash)}`);
    const log = await cabut.activity(owner.publicKey()); assert.ok(log.some((e) => e.what === "started") && log.some((e) => e.what === "stopped")); say("the owner can see every start and stop");
  },
  async "Money lent out in Blend comes back first"(say) {
    const [owner, safe, stranger] = await people(3), { Address, nativeToScVal, xdr } = await import("@stellar/stellar-sdk"), a = new Address(owner.publicKey()).toScVal(), f = (k, v) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v });
    await contractCall(Operation.invokeContractFunction({ contract: TESTNET.blend[0], function: "submit", args: [a, a, a, xdr.ScVal.scvVec([xdr.ScVal.scvMap([f("address", new Address(XLM).toScVal()), f("amount", nativeToScVal(30000000000n, { type: "i128" })), f("request_type", xdr.ScVal.scvU32(0))])])] }), owner);
    const has = await cabut.inspect(owner.publicKey()); assert.equal(has.lent.length, 1); say("finds 3,000 XLM lent out");
    const card = await make(owner, { to: safe.publicKey(), tokens: all(has), lent: has.lent }), before = await xlm(safe), r = await cabut.run(card, stranger);
    assert.ok((await xlm(safe)) - before > 9950); say(`withdrawn and moved in one transaction: ${tx(r.hash)}`);
  },
  async "A stolen key: an account that needs two"(say) {
    const [phone, safe, stranger] = await people(3), spare = Keypair.random();
    await classic(phone, Operation.setOptions({ signer: { ed25519PublicKey: spare.publicKey(), weight: 1 }, masterWeight: 1, lowThreshold: 2, medThreshold: 2, highThreshold: 2 }));
    await assert.rejects(classic(phone, Operation.payment({ destination: stranger.publicKey(), asset: Asset.native(), amount: "5000" }))); say("one stolen key cannot pay");
    const has = await cabut.inspect(phone.publicKey()); assert.equal(has.threshold, 2); const plan = { to: safe.publicKey(), tokens: all(has) };
    await refused(await make(phone, plan, phone), "signature"); say("one stolen key cannot make a card");
    const r = await cabut.run(await make(phone, plan, phone, spare), stranger); say(`the card both keys signed works without either of them: ${tx(r.hash)}`);
  },
  async "Guardians: two of three must agree"(say) {
    const [owner, safe, g1, g2, g3] = await people(5), has = await cabut.inspect(owner.publicKey());
    const card = await make(owner, { to: safe.publicKey(), tokens: all(has), guardians: [g1, g2, g3].map((g) => g.publicKey()), need: 2 });
    await cabut.agree(card, g1); await refused(card, "guardians"); say("one guardian is not enough");
    await cabut.agree(card, g3); assert.deepEqual((await cabut.status(card)).agreed, [true, false, true]); const r = await cabut.run(card, g3); say(`two are: ${tx(r.hash)}`);
  },
};

const only = process.argv[2], t0 = Date.now();
const results = await Promise.all(Object.entries(stories).filter(([n]) => !only || n.toLowerCase().includes(only.toLowerCase())).map(async ([name, story]) => {
  const lines = []; let error;
  try { await story((l) => lines.push(`  ok  ${l}`)); } catch (e) { error = e; lines.push(`  FAILED  ${e.stack ?? JSON.stringify(e)}`); }
  console.log(`\n${name}\n${lines.join("\n")}`); return !error;
}));
console.log(`\n${results.filter(Boolean).length} of ${results.length} stories passed in ${Math.round((Date.now() - t0) / 1000)} s. Contract ${TESTNET.contract}`);
process.exit(results.every(Boolean) ? 0 : 1);
