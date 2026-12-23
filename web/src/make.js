import { Keypair, StrKey } from "@stellar/stellar-sdk";
import { decodeCard, encodeCard } from "cabut-sdk";
import QRCode from "qrcode";
import { $, addr, busy, cabut, connectWallet, duration, el, note, save, short, testAccount } from "./common.js";

let signer, has, draft, problemsFor = 0;
const owner = () => (signer instanceof Keypair ? signer.publicKey() : signer.address);
const valid = (a) => StrKey.isValidEd25519PublicKey(a) || StrKey.isValidContract(a);
const people = () => $("guardians").value.split(/\s+/).filter(Boolean);
const chosen = (list, group) => list.filter((_, i) => $(`${group}${i}`)?.checked);

const kind = new URLSearchParams(location.search).get("for");
if (kind === "heir") $("wait").value = "2592000";

$("connect").onclick = () => busy($("connect"), "Opening your wallet", $("msg"), async () => use(await connectWallet()));
$("temp").onclick = () => busy($("temp"), "Creating it", $("msg"), async () => { await use(await testAccount()); $("demoSafe").hidden = false; });
$("makeSafe").onclick = () => busy($("makeSafe"), "Creating it", $("msg"), async () => { $("to").value = (await testAccount()).publicKey(); await checkTo(); });

async function use(s) {
  signer = s;
  has = await cabut.inspect(owner());
  $("who").replaceChildren(el("p", {}, "Signing with ", addr(owner()), signer instanceof Keypair ? " (a test account that lives only in this page)." : "."),
    has.threshold > Math.max(...has.signers.map((x) => x.weight)) ? note("good", "This account needs more than one key. That is the safest setup: you will sign once with each.") : note("", "This account has one key. If a thief copies it, they can be faster than your card. For savings, use an account that needs two keys."));
  const usable = has.tokens.filter((t) => t.usable), row = (id, on, title, small) => el("label", { className: "check" }, el("input", { type: "checkbox", id, checked: on }), el("span", {}, title, el("small", {}, small)));
  has.usable = usable;
  $("covers").replaceChildren(
    ...usable.map((t, i) => row(`t${i}`, true, `${t.code}: ${Number(t.balance).toLocaleString("en", { maximumFractionDigits: 7 })} now`, t.keep ? `All of it, except ${Number(t.keep) / 1e7} XLM the network needs in the account` : Number(t.balance) ? "Whatever the balance is by then" : "You hold none now; covered in case you receive some")),
    ...has.lent.map((l, i) => row(`l${i}`, !l.debt, "Money lent out in Blend", l.debt ? "You also have a loan there. Repay it first, or this part will be skipped" : "Withdrawn first, then moved")),
    ...has.approvals.map((a, i) => row(`a${i}`, true, `Approval open to ${short(a.spender)}`, "Closed first, so that app can no longer take this token")),
    has.approvals.length ? "" : el("p", { className: "help" }, "No open approvals found from the last days."));
  for (const id of ["s2", "s3", "s4", "signRow"]) $(id).hidden = false;
  $("to").focus();
}

async function checkTo() {
  const to = $("to").value.trim(), mine = ++problemsFor;
  if (!to) return $("toState").replaceChildren();
  if (!valid(to)) return $("toState").replaceChildren(note("bad", "This is not a Stellar address. It should start with G and have 56 characters."));
  if (to === owner()) return $("toState").replaceChildren(note("bad", "This is the account you are protecting. Choose another one."));
  const found = await cabut.problems(to, has.usable.filter((t) => Number(t.balance) > 0));
  if (mine !== problemsFor) return;
  $("toState").replaceChildren(...(found.length ? found.map((f) => note("bad", f)) : [note("good", "Ready to receive everything on this card.")]));
}
$("to").onchange = () => checkTo().catch((e) => $("toState").replaceChildren(note("bad", e.message)));
$("wait").onchange = explainWait; explainWait();
function explainWait() {
  $("waithelp").textContent = Number($("wait").value) ? "Anyone with the card can start the clock, so check “My cards” now and then. You can stop the card at any moment while it waits." : "Right for a card that pays yourself. For someone else, choose a waiting time.";
}
$("guardians").oninput = () => { $("needRow").hidden = !people().length; $("need").max = people().length; };

$("form").onsubmit = (ev) => {
  ev.preventDefault();
  busy($("sign"), "Waiting for your signature", $("msg"), async () => {
    if (!draft) {
      const to = $("to").value.trim(), guardians = people(), need = guardians.length ? Number($("need").value) : 0;
      if (!valid(to)) throw new Error("Enter the address that should receive the money.");
      if (guardians.some((g) => !valid(g))) throw new Error("One of the guardian addresses is not a Stellar address.");
      if (guardians.length && !(need >= 1 && need <= new Set(guardians).size)) throw new Error("Choose how many guardians must agree, from 1 up to the number you listed.");
      draft = await cabut.draft({ owner: owner(), to, tokens: chosen(has.usable, "t"), lent: chosen(has.lent, "l"), approvals: chosen(has.approvals, "a"), waitSeconds: Number($("wait").value), guardians, need });
    }
    const last = draft;
    try { await cabut.sign(draft, signer); } catch (e) { if (!draft.signatures.length) draft = null; throw e; }
    const weight = draft.signatures.reduce((n, s) => n + (has.signers.find((x) => x.address === s.key)?.weight ?? 0), 0);
    if (weight < has.threshold) {
      for (const id of ["s2", "s3", "s4"]) $(id).disabled = true; // what was signed cannot change any more
      const main = owner(), other = el("div", { role: "alert" });
      $("msg").replaceChildren(note("", "First signature added. Now connect the account's other key and sign again. ", el("button", { type: "button", className: "link", onclick: (e) => busy(e.target, "Opening your wallet", other, async () => {
        const s = await connectWallet();
        if (!has.signers.some((x) => x.address === s.address)) throw new Error("That key does not belong to this account.");
        signer = s; $("msg").replaceChildren(note("good", `Ready to sign with ${short(s.address)} for ${short(main)}.`));
      }) }, "Connect the other key")), other);
      return;
    }
    await finish(await encodeCard(last.signed));
  });
};

async function finish(text) {
  const card = await decodeCard(text), { info } = card, link = `${location.origin}/use.html#${text}`;
  save({ owner: info.owner, ticket: info.ticket, to: info.to, wait: info.wait, made: Date.now() });
  const qr = await QRCode.toDataURL(link, { errorCorrectionLevel: "L", margin: 1, scale: 6 });
  const until = new Date(Date.now() + 170 * 864e5).toLocaleDateString("en", { dateStyle: "long" });
  $("form").hidden = true; $("done").hidden = false;
  $("done").replaceChildren(
    el("div", { className: "paper" }, el("img", { src: qr, alt: "QR code that opens this card" }),
      el("div", {}, el("h2", {}, info.wait ? "If I can no longer answer" : "In case of emergency"),
        el("p", {}, "Scan this with a phone and follow the page. It moves my money to ", el("b", {}, short(info.to)), " and nowhere else."),
        el("dl", { className: "facts" }, el("dt", {}, "Account"), el("dd", {}, info.owner), el("dt", {}, "Goes to"), el("dd", {}, info.to), el("dt", {}, "Works"), el("dd", {}, info.wait ? `${duration(info.wait)} after it is started` : "at once"),
          ...(info.need ? [el("dt", {}, "Needs"), el("dd", {}, `${info.need} of ${info.guardians.length} guardians`)] : []), el("dt", {}, "Valid until"), el("dd", {}, `about ${until}`)))),
    el("p", { className: "acts noprint" }, el("button", { className: "btn", onclick: () => print() }, "Print or save as PDF"),
      el("button", { className: "btn quiet", onclick: async (e) => { await navigator.clipboard.writeText(link); e.target.textContent = "Copied"; } }, "Copy the link"), el("a", { className: "btn quiet", href: link, target: "_blank", rel: "noopener" }, "See what the holder sees")),
    el("div", { className: "note noprint" }, el("p", {}, "This page does not keep the card. Print it or copy it before you leave. To cancel it later, open ", el("a", { href: `mine.html?owner=${info.owner}` }, "My cards"), " in this browser.")));
  $("done").scrollIntoView();
}
