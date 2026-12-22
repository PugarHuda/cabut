// Deploys the contract to testnet from a throwaway account and keeps it alive as long as the network allows. Prints the id for sdk/index.js.
// With an id as argument it only extends that contract's life.
import { Address, Contract, Keypair, Operation, SorobanDataBuilder, TransactionBuilder, rpc, scValToNative, xdr } from "@stellar/stellar-sdk";
import crypto from "node:crypto"; import fs from "node:fs";
import { Cabut, TESTNET } from "../sdk/index.js";

const s = new rpc.Server(TESTNET.rpc), k = Keypair.random(), wasm = fs.readFileSync(new URL("../contract/out/cabut_cards.wasm", import.meta.url)), hash = crypto.createHash("sha256").update(wasm).digest();
await fetch(`https://friendbot.stellar.org?addr=${k.publicKey()}`);
async function send(op, data) {
  const b = new TransactionBuilder(await s.getAccount(k.publicKey()), { fee: "2000000", networkPassphrase: TESTNET.passphrase }).setTimeout(120).addOperation(op);
  if (data) b.setSorobanData(data);
  const t = await s.prepareTransaction(b.build()); t.sign(k);
  const { hash: h } = await s.sendTransaction(t), r = await s.pollTransaction(h, { attempts: 40 });
  if (r.status !== "SUCCESS") throw new Error(`${r.status} ${h}`);
  return r.returnValue && scValToNative(r.returnValue);
}
let id = process.argv[2];
if (!id) {
  await send(Operation.uploadContractWasm({ wasm }));
  id = String(await send(Operation.createCustomContract({ address: new Address(k.publicKey()), wasmHash: hash })));
}
const code = xdr.LedgerKey.contractCode(new xdr.LedgerKeyContractCode({ hash })), max = await new Cabut().longestLife();
await send(Operation.extendFootprintTtl({ extendTo: max - 100 }), new SorobanDataBuilder().setReadOnly([new Contract(id).getFootprint(), code]).build());
console.log("contract", id, "\nwasm sha256", hash.toString("hex"), "\nalive for about", Math.floor(max / 17280), "days");
