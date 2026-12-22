import assert from "node:assert/strict"; import fs from "node:fs"; import test from "node:test";
import { Cabut, TESTNET, decodeCard, encodeCard } from "../index.js";
const f = JSON.parse(fs.readFileSync(new URL("fixture.json", import.meta.url)));

test("a card reads back as what the owner signed", async () => {
  const { info } = await decodeCard(f.card);
  assert.deepEqual([info.owner, info.to, info.guardians, info.need, info.wait], [f.owner, f.to, [f.guardian], 1, 86400]);
  assert.match(info.ticket, /^[0-9a-f]{64}$/); assert.equal(info.sweep[0][1], 60000000n); // XLM comes first and leaves 6 behind
});
test("links, spaces and re-encoding do not change a card", async () => {
  const { entry } = await decodeCard(`  https://example.org/use.html#${f.card}\n`);
  assert.equal(await encodeCard(entry), f.card);
});
test("damaged and foreign text is refused in plain words", async () => {
  await assert.rejects(decodeCard(f.card.slice(0, -20)), /damaged/); await assert.rejects(decodeCard("hello"), /not a Cabut card/); await assert.rejects(decodeCard("cabut1.!!!"), /damaged/);
});
test("a card for another contract is never sent", async () => {
  const other = new Cabut({ ...TESTNET, contract: "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC" }), card = await decodeCard(f.card);
  await assert.rejects(other.preview(card), /another contract/); assert.throws(() => other.run(card, {}), /another contract/);
});
test("network errors become reasons", () => {
  const c = new Cabut(), why = (e) => c.explain(e).reason;
  assert.deepEqual(["Error(Contract, #2)", "Error(Contract, #6)", "HostError: Error(Auth, ExistingValue)", "HostError: Error(Auth, InvalidAction)", "boom"].map(why), ["stopped", "guardians", "used", "signature", "unknown"]);
});
