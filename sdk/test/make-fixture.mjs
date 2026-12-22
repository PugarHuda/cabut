// Writes fixture.json: a card really signed on testnet by a throwaway account, so the other tests need no network
import { Keypair } from "@stellar/stellar-sdk"; import fs from "node:fs"; import { Cabut, encodeCard } from "../index.js";
const [owner, to, g] = [Keypair.random(), Keypair.random(), Keypair.random()], c = new Cabut(); await fetch(`https://friendbot.stellar.org?addr=${owner.publicKey()}`); await fetch(`https://friendbot.stellar.org?addr=${to.publicKey()}`);
const has = await c.inspect(owner.publicKey()), d = await c.sign(await c.draft({ owner: owner.publicKey(), to: to.publicKey(), tokens: has.tokens.filter((t) => t.usable), waitSeconds: 86400, guardians: [g.publicKey()], need: 1 }), owner);
fs.writeFileSync(new URL("fixture.json", import.meta.url), JSON.stringify({ card: await encodeCard(d.signed), owner: owner.publicKey(), to: to.publicKey(), guardian: g.publicKey() }, null, 2) + "\n");
