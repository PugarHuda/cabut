# Card format, draft 1

A card is a Soroban authorization entry an account signed ahead of time, written so that any wallet can make one and any site can send it.

```
cabut1.<base64url( raw-deflate( XDR of SorobanAuthorizationEntry ) )>
```

- **Nothing outside the signature.** The text carries no other fields. A reader takes the owner, the receiving address, the tokens and every term from the signed call itself, so what is shown is what was signed.
- **In a link** the card goes after `#`. Browsers do not send that part to the server.
- **The signed call** is `run(owner, card)` on the contract, where `card` has these fields:

| Field | Type | Meaning |
|---|---|---|
| `to` | Address | the only place the money can go |
| `cancel` | Vec<(Address, Address)> | (token, spender) approvals to close first |
| `exits` | Vec<(Address, Symbol, Vec<Val>)> | calls that bring money back to the owner, such as a lending pool withdrawal |
| `sweep` | Vec<(Address, i128)> | (token, amount to leave behind) |
| `wait` | u64 | seconds between `start` and `run`; 0 means at once |
| `guardians`, `need` | Vec<Address>, u32 | who must call `agree`, and how many of them |
| `until` | u32 | last ledger the card can be used in |
| `ticket` | BytesN<32> | random; names the card in `start`, `stop` and `agree` |

## Making one

1. Simulate `run` with `wait` 0 and no guardians, from any other source account. The network returns the call tree the owner has to allow. A card with a wait cannot be simulated as it is, because the contract refuses it.
2. Put the real `wait`, `guardians` and `need` into the arguments of the root call. The calls inside do not change.
3. Sign it. `signatureExpirationLedger` is at most the current ledger plus the network's `max_entry_ttl` (3,110,400 ledgers, about 180 days). If the account needs several keys, add every signature, ordered by public key.
4. Keep the credential type the simulation returned (`ADDRESS_V2` today). Changing it makes the signature invalid.

## Reading one

Refuse a card whose root call is not `run` on a contract you know. Then simulate it with its signature and show the result before anyone sends it.

This is a draft by one project. It is not a Stellar standard.
