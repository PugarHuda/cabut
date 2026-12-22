# cabut-sdk

Add an emergency card to a Stellar wallet. Testnet only, and the contract has not been reviewed by anyone outside the project.

```js
import { Cabut, encodeCard, decodeCard } from "cabut-sdk";

const cabut = new Cabut();
const has = await cabut.inspect(owner);                     // tokens, open approvals, money lent out, keys
const draft = await cabut.draft({ owner, to: safeAddress, tokens: has.tokens.filter((t) => t.usable), approvals: has.approvals, lent: has.lent });
await cabut.sign(draft, wallet);                            // once per key; nothing is sent
const text = await encodeCard(draft.signed);                // for a QR code or a file

const card = await decodeCard(text);
await cabut.preview(card);                                  // what it would move now, or why it would be refused
await cabut.run(card, anyone);                              // `anyone` pays the fee
```

`wallet` and `anyone` are a `Keypair` or `{ address, signTransaction, signAuthEntry }`. `signAuthEntry` receives the preimage as base64 XDR and returns the 64-byte signature.
For a card that waits, pass `waitSeconds` to `draft`; the holder calls `start`, the owner can call `stop`. For guardians, pass `guardians` and `need`; each one calls `agree`.
