import { $, addr, busy, cabut, connectWallet, duration, el, note, saved, txLink } from "./common.js";

let wallet;
const words = { started: "Started by someone holding it", stopped: "Stopped by you", ran: "Used" };
$("owner").value = new URLSearchParams(location.search).get("owner") ?? saved()[0]?.owner ?? "";
$("look").onclick = () => busy($("look"), "Looking", $("msg"), list);
$("connect").onclick = () => busy($("connect"), "Opening your wallet", $("msg"), async () => { wallet = await connectWallet(); $("owner").value = wallet.address; await list(); });

async function list() {
  const owner = $("owner").value.trim();
  if (!/^G[A-Z2-7]{55}$/.test(owner)) throw new Error("Enter an account address. It starts with G and has 56 characters.");
  const log = await cabut.activity(owner), cards = saved().filter((c) => c.owner === owner);
  for (const e of log) if (e.ticket && !cards.some((c) => c.ticket === e.ticket)) cards.push({ owner, ticket: e.ticket }); // made in another browser
  const row = (c) => {
    const mine = log.filter((e) => e.ticket === c.ticket), dead = mine.some((e) => e.what === "stopped"), live = mine.find((e) => e.what === "started"), msg = el("div", { role: "alert" });
    return el("article", { className: "panel" }, el("h2", {}, dead ? "Stopped card" : live ? "Someone started this card" : "Card"),
      c.to ? el("p", {}, "Pays ", addr(c.to), c.wait ? `, ${duration(c.wait)} after it is started.` : ", at once.", ` Made ${new Date(c.made).toLocaleDateString("en", { dateStyle: "medium" })}.`) : el("p", {}, "Made in another browser."),
      live && !dead ? note("bad", `Started ${new Date(live.at).toLocaleString("en")}. If you are fine, stop it now.`) : null,
      dead ? el("p", {}, "It can never be used again.") : el("p", { className: "acts" }, el("button", { className: `btn ${live ? "" : "quiet"}`, onclick: (e) => busy(e.target, "Stopping", msg, async () => { wallet ??= await connectWallet(); if (wallet.address !== owner) { wallet = null; throw new Error("Connect the account that signed this card."); } await cabut.stop({ owner, ticket: c.ticket }, wallet); await list(); }) }, "Stop this card for good")), msg);
  };
  $("list").replaceChildren(...cards.map(row), cards.length ? "" : el("div", { className: "panel" }, el("p", {}, "No cards found. Cards made in another browser appear here once someone starts them.")),
    el("h2", {}, "What happened lately"),
    log.length ? el("ul", {}, ...log.map((e) => el("li", {}, `${new Date(e.at).toLocaleString("en")}: ${words[e.what] ?? e.what}. `, el("a", { href: txLink(e.tx), target: "_blank", rel: "noopener" }, "See the transaction")))) : el("p", {}, "Nothing in the last days."),
    note("", "Get told when a card is started: add ", el("a", { href: `/api/feed?owner=${owner}` }, "this feed"), " to any feed reader or automation tool."));
}
if ($("owner").value) $("look").click();
