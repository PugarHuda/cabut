// Every step that needs a wallet, on the real site and the real test network. The wallet is a stand-in that speaks the
// extension's own message protocol (@stellar/freighter-api), so nobody has to click. node scripts/wallet.mjs [site]
import { Keypair, Operation, TransactionBuilder, hash, rpc } from "@stellar/stellar-sdk";
import { chromium } from "playwright";
import { TESTNET } from "cabut-sdk";

const site = process.argv[2] ?? "https://cabut.vercel.app", server = new rpc.Server(TESTNET.rpc), browser = await chromium.launch();
const fund = async (k) => { for (let i = 0; !(await fetch(`https://friendbot.stellar.org?addr=${k.publicKey()}`)).ok; i++) { if (i === 3) throw new Error("the faucet is busy"); await new Promise((r) => setTimeout(r, 2000)); } return k; };

/** A browser whose wallet holds the given keys; `use(k)` switches the active one. */
async function withWallet(...keys) {
  let active = keys[0]; const ctx = await browser.newContext(), errors = [];
  await ctx.exposeFunction("fakeWallet", (m) => {
    const me = { publicKey: active.publicKey(), signerAddress: active.publicKey() };
    if (m.type === "SUBMIT_AUTH_ENTRY") return { ...me, signedAuthEntry: Buffer.from(active.sign(hash(Buffer.from(m.entryXdr, "base64")))).toString("base64") };
    if (m.type === "SUBMIT_TRANSACTION") { const tx = TransactionBuilder.fromXDR(m.transactionXdr, TESTNET.passphrase); tx.sign(active); return { ...me, signedTransaction: tx.toXDR() }; }
    return { ...me, isConnected: true, isAllowed: true };
  });
  await ctx.addInitScript(() => addEventListener("message", async (e) => { if (e.data?.source === "FREIGHTER_EXTERNAL_MSG_REQUEST") postMessage({ ...(await window.fakeWallet(e.data)), source: "FREIGHTER_EXTERNAL_MSG_RESPONSE", messagedId: e.data.messageId }, location.origin); }));
  ctx.setDefaultTimeout(25_000);
  const open = async (path) => { const p = await ctx.newPage(); p.on("pageerror", (e) => errors.push(e.message)); await p.goto(new URL(path, site).href); return p; };
  return { open, errors, use: (k) => { active = k; } };
}
const pick = async (page, button) => { await button.click(); const v = page.getByText("Varial", { exact: true }); await v.waitFor(); await v.click(); }; // waits first: the list is reordered before it is shown
const make = async (w, to, more = async () => {}) => {
  const p = await w.open("/make.html"); await pick(p, p.locator("#connect"));
  await p.fill("#to", to); await p.locator("#to").blur(); await p.getByText("Ready to receive everything").waitFor(); await more(p); await p.click("#sign"); return p;
};
const link = async (p) => { await p.locator(".paper, #msg .note.bad").first().waitFor(); if (!(await p.locator(".paper").count())) throw new Error(`the page says: ${await p.locator("#msg").innerText()}`); return p.getByText("See what the holder sees").getAttribute("href"); };

const stories = {
  "an owner makes a waiting card, a holder starts it, the owner stops it": async () => {
    const [owner, safe] = await Promise.all([1, 2].map(() => fund(Keypair.random()))), w = await withWallet(owner);
    const card = await link(await make(w, safe.publicKey(), (p) => p.selectOption("#wait", "60")));
    const holder = await w.open(card); await holder.getByText("Start it without a wallet").click(); await holder.getByText(/It can be sent in/).waitFor();
    const mine = await w.open("/mine.html"); await mine.getByText("Someone started this card").waitFor();
    await pick(mine, mine.getByText("Stop this card for good")); await mine.getByText("It can never be used again.").waitFor();
    const after = await w.open(card); await after.locator("#view .note.bad").waitFor(); const said = await after.locator("#view .note.bad").innerText();
    if (!/stopped/i.test(said)) throw new Error(`the holder still reads: ${said}`); return w;
  },
  "an account with two keys signs once with each, and the card works": async () => {
    const [owner, safe] = await Promise.all([1, 2].map(() => fund(Keypair.random()))), second = Keypair.random(), w = await withWallet(owner, second);
    const tx = new TransactionBuilder(await server.getAccount(owner.publicKey()), { fee: "1000", networkPassphrase: TESTNET.passphrase }).setTimeout(60)
      .addOperation(Operation.setOptions({ signer: { ed25519PublicKey: second.publicKey(), weight: 1 }, lowThreshold: 2, medThreshold: 2, highThreshold: 2 })).build();
    tx.sign(owner); await server.pollTransaction((await server.sendTransaction(tx)).hash, { attempts: 20 });
    const p = await make(w, safe.publicKey()); await p.getByText("First signature added").waitFor(); w.use(second);
    await pick(p, p.getByText("Connect the other key")); await p.locator("#msg .note.good, #msg .note.bad").first().waitFor().catch(() => {}); if (!(await p.getByText("Ready to sign with").count())) throw new Error(`the page says: ${await p.locator("#msg").innerText()}`); await p.click("#sign");
    const holder = await w.open(await link(p)); await holder.getByText("Send it without a wallet").click(); await holder.getByText("The money is safe").waitFor(); return w;
  },
  "a guardian agrees, then the card can be sent": async () => {
    const [owner, safe, guardian] = await Promise.all([1, 2, 3].map(() => fund(Keypair.random()))), w = await withWallet(owner, guardian);
    const p = await make(w, safe.publicKey(), async (q) => { await q.fill("#guardians", guardian.publicKey()); await q.fill("#need", "1"); });
    const holder = await w.open(await link(p)); w.use(guardian);
    await pick(holder, holder.getByText("Agree with my wallet")); await pick(holder, holder.getByText("Send it with my wallet")); await holder.getByText("The money is safe").waitFor(); return w;
  },
};
const done = await Promise.allSettled(Object.entries(stories).map(async ([name, run]) => { try { const w = await run(); if (w.errors.length) throw new Error(w.errors.join("; ")); console.log("ok    ", name); } catch (e) { console.log("FAILED", name, "\n      ", String(e.message).slice(0, 700)); throw e; } }));
await browser.close(); process.exitCode = done.some((d) => d.status === "rejected") ? 1 : 0;
