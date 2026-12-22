import { decodeCard } from "cabut-sdk";
import { $, addr, busy, cabut, connectWallet, duration, el, note, testAccount, txLink } from "./common.js";

$("open").onclick = () => busy($("open"), "Opening", $("msg"), () => show($("text").value));
const fromLink = () => { if (location.hash.startsWith("#cabut1.")) show(location.hash).catch((e) => $("msg").replaceChildren(note("bad", e.message))); };
addEventListener("hashchange", fromLink); fromLink();

let names = {}, timer;
async function show(text) {
  clearTimeout(timer);
  const card = await decodeCard(text), { info } = card;
  $("ask").hidden = true;
  $("view").replaceChildren(el("p", {}, "Reading the card…"));
  const [status, preview] = await Promise.all([cabut.status(card), cabut.preview(card)]);
  await Promise.all(info.sweep.map(async ([id]) => { names[id] ??= await cabut.read(id, "symbol").then((s) => (s === "native" ? "XLM" : s), () => id.slice(0, 6)); }));
  const msg = el("div", { role: "alert" }), left = status.readyAt ? status.readyAt - Date.now() / 1000 : null;
  const pay = (label, what, act) => el("div", {}, el("p", { className: "acts" },
    el("button", { className: "btn", onclick: (e) => busy(e.target, "Working", msg, async () => done(what, await act(await connectWallet()))) }, `${label} with my wallet`),
    what !== "agreed" && el("button", { className: "btn quiet", onclick: (e) => busy(e.target, "Working", msg, async () => done(what, await act(await testAccount()))) }, `${label} without a wallet`)),
    el("p", { className: "help" }, what === "agreed" ? "Connect one of the guardian accounts listed above." : "Whoever sends it pays a small fee and gets no access to the money. Without a wallet, a test account pays."));
  const done = async (what, r) => {
    if (what !== "sent") { await show(text); $("view").prepend(note("good", what === "started" ? "Started. The owner can see this and stop it. " : "Your agreement is recorded. ", el("a", { href: txLink(r.hash), target: "_blank", rel: "noopener" }, "See the transaction"))); return; }
    const moved = info.sweep.map(([id], i) => [names[id], Number(r.value[i]) / 1e7]).filter(([, n]) => n > 0).map(([c, n]) => `${n.toLocaleString("en", { maximumFractionDigits: 7 })} ${c}`).join(", ");
    $("view").replaceChildren(el("div", { className: "panel" }, el("h2", {}, "The money is safe"), el("p", {}, `${moved} moved to `, addr(info.to), "."), el("p", {}, el("a", { href: txLink(r.hash), target: "_blank", rel: "noopener" }, "See the transaction")), el("p", { className: "help" }, "This card is now used up.")));
  };
  const next = () => {
    if (preview.ok) {
      const what = info.sweep.map(([id], i) => [names[id], Number(preview.moved[i]) / 1e7]), zero = what.filter(([, n]) => !n).map(([c]) => c);
      return [note("good", "Ready. It would move ", el("b", {}, what.filter(([, n]) => n).map(([c, n]) => `${n.toLocaleString("en", { maximumFractionDigits: 7 })} ${c}`).join(", ")), " right now."), zero.length ? note("", `Nothing would move for ${zero.join(", ")}: there is none, or the receiving address cannot hold it. Each card works once, so sort that out first if it matters.`) : null, pay("Send it", "sent", (p) => cabut.run(card, p))];
    }
    if (status.stopped || ["used", "expired", "signature", "stopped"].includes(preview.reason)) return [note("bad", preview.text)];
    const out = [note(preview.reason === "nothing" || preview.reason === "unknown" ? "bad" : "", preview.reason === "waiting" && left > 0 ? `Started. It can be sent in ${duration(left)}, unless the owner stops it first.` : preview.text)];
    if (preview.reason === "not-started") out.push(el("p", {}, `Starting it begins a wait of ${duration(info.wait)}. The owner can stop it during that time.`), pay("Start it", "started", (p) => cabut.start(card, p)));
    if (preview.reason === "waiting" && left !== null) timer = setTimeout(() => show(text), Math.min(Math.max(left * 1000 + 6000, 6000), 6e5));
    if (info.need > status.agreed.filter(Boolean).length) out.push(pay("Agree", "agreed", (p) => { if (!info.guardians.includes(p.address)) throw new Error("That account is not one of this card's guardians."); return cabut.agree(card, p); }));
    return out;
  };
  $("view").replaceChildren(el("div", { className: "panel" }, el("h2", {}, "What this card does"),
    el("dl", { className: "facts" },
      el("dt", {}, "Takes from"), el("dd", {}, addr(info.owner)), el("dt", {}, "Sends only to"), el("dd", {}, addr(info.to)),
      el("dt", {}, "Tokens"), el("dd", {}, info.sweep.map(([id]) => names[id]).join(", ")),
      ...(info.exits.length ? [el("dt", {}, "First"), el("dd", {}, "withdraws money from ", ...info.exits.flatMap(([c]) => [addr(c), " "]))] : []),
      ...(info.cancel.length ? [el("dt", {}, "Closes"), el("dd", {}, `${info.cancel.length} open approval${info.cancel.length > 1 ? "s" : ""}`)] : []),
      el("dt", {}, "Wait"), el("dd", {}, info.wait ? duration(info.wait) : "none"),
      ...(info.need ? [el("dt", {}, `Guardians, ${info.need} needed`), el("dd", {}, ...info.guardians.flatMap((g, i) => [addr(g), status.agreed[i] ? " agreed" : " not yet", el("br")]))] : []),
      el("dt", {}, "Valid for"), el("dd", {}, status.daysLeft > 0 ? `about ${status.daysLeft} more days` : "less than a day")),
    ...next().filter(Boolean), msg));
}
