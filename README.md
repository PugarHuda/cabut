# Cabut

**An emergency card for your Stellar account.** Sign one card while all is well and give it to someone. If you lose your phone or your key, they send it, and your money moves to the safe address you chose. It cannot go anywhere else.

*Cabut* is Indonesian for both "revoke" and "get out of here".

**[Try it](https://cabut.vercel.app)**: press Start on the first page. It loses a phone on the real test network in under a minute, with no wallet.

## Check it yourself

```
npm install
npm run judge          # five stories on testnet with fresh accounts, about a minute
npm test               # the card format, offline
npm run test:contract  # contract tests (Rust)
npm run test:wallet    # stop, two keys and guardians on the live site, with a stand-in wallet
npm run dev            # the site
```

| Story | What `npm run judge` proves | Example |
|---|---|---|
| Lost phone | a stranger sends the card and pays the fee; money received after signing moves too; an open approval is closed; a changed address and a second use are refused | [transaction](https://stellar.expert/explorer/testnet/tx/74bd0b993dc81922805022a236fb45c3a3acb55de90d20049ec33484d65b54c7) |
| Heir | the card has to be started and has to wait; the owner stops it for good | [transaction](https://stellar.expert/explorer/testnet/tx/2cfad52eada6ee2c233d5516ada295a17b09af9563fe599af5517f267e5b4782) |
| Money lent out | withdraws from Blend, then moves it, in one transaction | [transaction](https://stellar.expert/explorer/testnet/tx/b98f5cb7e11fc03b33823cd7bc50a7b23b525439f4b8a6cc2db348e6b73ac973) |
| Stolen key | in an account that needs two keys, one stolen key can neither pay nor make a card; the card both signed still works | [transaction](https://stellar.expert/explorer/testnet/tx/7db0381aeefffa79529b7c19ed7b97dda78f915612f52aadb0cc900cf4cb466b) |
| Guardians | two of three people have to agree | [transaction](https://stellar.expert/explorer/testnet/tx/f11dd6174e4b824155a3f6b513a374985cbb5a534e553443c2b779315aad49b2) |

Contract on testnet: [`CCGUOKGF…EIX3SO`](https://stellar.expert/explorer/testnet/contract/CCGUOKGFGLPBFHZASJIPV5AFOBXXHSJIRYXOXIR6AO54SH65YTEIX3SO). It has no admin and no upgrade function.

## How it works

The owner signs a Soroban authorization for one call, `run(owner, card)`, and everything that call may do. Nothing is sent. The signature, packed into 700 to 900 characters, is the card.

- **Why it survives.** A Soroban authorization has its own nonce, so later payments from the account do not cancel it. A pre-signed classic transaction stops working after the next one.
- **Why it cannot be bent.** The receiving address is part of what was signed. Changing it makes the signature invalid.
- **How it moves a balance nobody knows yet.** The owner signs an approval to the contract instead of a transfer. The contract uses it and closes it inside the same call. If it cannot be closed, everything is undone.
- **Why it is not wasted.** A card that would move nothing is refused, and a refused card is not used up.
- **Why ordinary accounts.** Existing keypair accounts can sign these, and every classic asset, USDC included, has a token contract. No deposit, no smart wallet, no migration.

The sender needs no right over the money. [The card format](docs/card-format.md) is written down so other wallets can make cards and other sites can send them; [`sdk/`](sdk) does both.

## Limits

- **One key, stolen:** the thief can be faster than your card. Use an account with two keys for savings.
- **It does not replace a backup** of the safe address. If that key is lost too, the money is gone.
- **It lasts about 170 days.** The network allows about 180. Then you sign a new one.
- **It covers what it lists.** Common tokens are listed ahead of time, others need a new card. Of lending pools, only Blend's test pool is supported, and only without a loan. XLM in open offers stays behind.
- **A finder can start a waiting card** or send an immediate one. The money still only goes where you decided. Watch "My cards" or its feed, or name guardians.
- **Exchange deposit addresses do not work** if they need a memo.
- **Approvals are found from recent events**, as far back as the public RPC server remembers (about a week).
- **Testnet only.** Nobody outside this project has reviewed the contract.

## Similar projects

- [SwiftEx Recovery](https://github.com/SwiftExWallet/swiftex_recovery_contracts): recovery for existing wallets through a proof of email, with a delay the owner can cancel. It needs a relayer and keeps an allowance open; it also helps someone who has nothing but their email, which a card does not.
- [Stellar Social Recovery](https://github.com/davedumto/stellar-social-recovery): guardians and a time lock for a new smart account.
- [SEP-30](https://github.com/stellar/stellar-protocol/blob/master/ecosystem/sep-0030.md): recovery servers become signers and give the account back. A card needs no server, but moves the money instead.
- [Lifeboat](https://github.com/saintzak/lifeboat-stellar): single-key evacuation from a smart vault.

## Layout

`contract/` Rust, one file and its tests. `sdk/` one JavaScript file. `web/` the site, plain modules built with Vite. `api/feed.js` an Atom feed that says when a card was started. `scripts/` deploy and judge.

MIT
