import { Address } from "@stellar/stellar-sdk";
import { decodeCard, encodeCard } from "cabut-sdk";
import { $, busy, cabut, el, note, short, testAccount, txLink } from "./common.js";

const step = (i, state) => { document.querySelector(`[data-step="${i}"]`).dataset.state = state; };
const say = (i, text) => { document.querySelector(`[data-step="${i}"] span`).textContent = text; };

$("run").onclick = () => busy($("run"), "Running", $("out"), async () => {
  let at = 0;
  const now = (i) => { if (i) step(i - 1, "done"); at = i; step(i, "now"); };
  for (let i = 0; i < 5; i++) step(i, "");
  try {
    now(0);
    const [rina, safe, sister, thief] = await Promise.all([1, 2, 3, 4].map(testAccount));
    const has = await cabut.inspect(rina.publicKey());
    say(0, `${Number(has.tokens[0].balance).toLocaleString("en")} test XLM in ${short(rina.publicKey())}.`);
    now(1);
    const draft = await cabut.sign(await cabut.draft({ owner: rina.publicKey(), to: safe.publicKey(), tokens: has.tokens.filter((t) => t.usable) }), rina);
    const text = await encodeCard(draft.signed), card = await decodeCard(text);
    say(1, `${text.length} characters, small enough for a QR code. Nothing was sent.`);
    now(2);
    // from here on Rina's key is not used again
    now(3);
    const bent = await decodeCard(text), to = bent.entry.rootInvocation.function.contractFn.args[1].value.find((e) => String(e.key.value) === "to");
    to.val = new Address(thief.publicKey()).toScVal();
    if ((await cabut.preview(bent)).ok) throw new Error("The network accepted a changed card. That should be impossible; please tell us.");
    say(3, "Refused. The address is part of what Rina signed.");
    now(4);
    const r = await cabut.run(card, sister), i = has.tokens.findIndex((t) => t.name === "native");
    const got = Number(r.value[i]) / 1e7;
    say(4, `${got.toLocaleString("en")} XLM reached Rina's safe address.`);
    step(4, "done");
    $("out").replaceChildren(note("good", `Rina's key is gone and the money is safe. `, el("a", { href: txLink(r.hash), target: "_blank", rel: "noopener" }, "See the transaction"), "."));
  } catch (e) { step(at, "bad"); throw e; }
});
