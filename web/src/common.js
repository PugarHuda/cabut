import "./style.css";
import { Keypair } from "@stellar/stellar-sdk";
import { Cabut, TESTNET } from "cabut-sdk";

export const cabut = new Cabut(TESTNET);
export const $ = (id) => document.getElementById(id);
export const short = (a) => `${a.slice(0, 5)}…${a.slice(-5)}`;
export const txLink = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** Builds elements without ever parsing text as HTML: cards and addresses come from strangers. */
export function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) if (k.startsWith("on")) n.addEventListener(k.slice(2), v); else if (k in n && k !== "list") n[k] = v; else n.setAttribute(k, v);
  n.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return n;
}
export const note = (kind, ...c) => el("div", { className: `note ${kind}` }, el("p", {}, ...c));
export const addr = (a) => el("a", { href: `https://stellar.expert/explorer/testnet/${a.startsWith("C") ? "contract" : "account"}/${a}`, target: "_blank", rel: "noopener", title: a }, short(a));

/** Runs an action behind a button: no double clicks, and errors land in `where` in plain words. */
export async function busy(button, label, where, action) {
  const old = button.textContent; button.disabled = true; button.textContent = label; where.replaceChildren();
  try { return await action(); } catch (e) { where.replaceChildren(note("bad", friendly(e))); where.scrollIntoView({ block: "center" }); } finally { button.disabled = false; button.textContent = old; }
}
const friendly = (e) => {
  const m = String(e?.message ?? e);
  if (/reject|declin|denied|cancel|closed/i.test(m)) return "You closed the wallet without signing. Nothing was sent.";
  if (/Account not found/i.test(m)) return "The account paying the fee has no test XLM yet.";
  return m;
};

/** A funded account that lives only in this page. */
export async function testAccount() {
  const k = Keypair.random();
  for (let i = 0; ; i++) {
    if ((await fetch(`https://friendbot.stellar.org?addr=${k.publicKey()}`)).ok) return k;
    if (i === 3) throw new Error("The test network's faucet is busy. Try again in a minute.");
    await pause(1500);
  }
}

let kit;
/** Varial (formerly Freighter), xBull, Lobstr and the others behind one picker, loaded only when somebody asks for it. */
export async function connectWallet() {
  kit ??= (async () => {
    const [{ StellarWalletsKit }, { defaultModules }, { Networks }] = await Promise.all([import("@creit.tech/stellar-wallets-kit/sdk"), import("@creit.tech/stellar-wallets-kit/modules/utils"), import("@creit.tech/stellar-wallets-kit/types")]);
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
    return StellarWalletsKit;
  })();
  const k = await kit, choice = k.authModal(), box = document.body.lastElementChild;
  // opened a second time, the picker shows its list before it listens, and a quick click would be lost. Show it when it is ready
  box.style.visibility = "hidden"; await k.refreshSupportedWallets(); await pause(100); box.style.visibility = "";
  const { address } = await choice, on = { networkPassphrase: TESTNET.passphrase, address };
  return {
    address,
    signTransaction: async (x) => (await k.signTransaction(x, on)).signedTxXdr,
    signAuthEntry: async (x) => {
      const r = await k.signAuthEntry(x, on);
      if (!r.signedAuthEntry) throw new Error("This wallet cannot sign a card. Try Varial (formerly Freighter).");
      return Uint8Array.from(atob(r.signedAuthEntry), (c) => c.charCodeAt(0));
    },
  };
}

/** Cards made in this browser, so the owner can stop them later. Only the ticket is kept, never the signed card. */
const KEY = "cabut.cards";
export const saved = () => { try { return JSON.parse(localStorage.getItem(KEY)) ?? []; } catch { return []; } };
export const save = (c) => localStorage.setItem(KEY, JSON.stringify([c, ...saved()].slice(0, 50)));

export const duration = (s) => { for (const [n, w] of [[86400, "day"], [3600, "hour"], [60, "minute"]]) if (s >= n) { const v = Math.ceil(s / n); return `${v} ${w}${v > 1 ? "s" : ""}`; } return `${Math.max(0, Math.ceil(s))} seconds`; };
$("contract").href = `https://stellar.expert/explorer/testnet/contract/${TESTNET.contract}`;
document.querySelector(`nav a[href="${location.pathname.split("/").pop()}"]`)?.setAttribute("aria-current", "page");
