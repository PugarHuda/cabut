#![no_std]
//! Cards: powers an ordinary Stellar account signs in advance. A card can close approvals, take money out of other contracts and move
//! tokens to one address, and nothing else. It may have to wait, and the owner can stop it. No deposits, no admin, no upgrade.
use soroban_sdk::{
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error, token, Address, BytesN, Env,
    InvokeError, Symbol, Val, Vec,
};

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    NothingMoved = 1,
    Stopped = 2,
    NotStarted = 3,
    TooEarly = 4,
    Expired = 5,
    NotEnoughGuardians = 6,
}

/// What the owner signs. `ticket` is random: knowing it means having seen the card.
#[contracttype]
#[derive(Clone)]
pub struct Card {
    pub to: Address,
    /// (token, spender) approvals to close
    pub cancel: Vec<(Address, Address)>,
    /// (contract, function, arguments) calls that bring money back to the owner first, such as a lending pool withdrawal
    pub exits: Vec<(Address, Symbol, Vec<Val>)>,
    /// (token, amount to leave behind)
    pub sweep: Vec<(Address, i128)>,
    /// seconds between `start` and `run`; 0 means at once
    pub wait: u64,
    /// people who must agree before `run`, and how many of them; 0 means the card alone is enough
    pub guardians: Vec<Address>,
    pub need: u32,
    /// last ledger the card can be used in
    pub until: u32,
    pub ticket: BytesN<32>,
}

#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum State {
    Started(u64),
    Stopped,
}

#[contracttype]
pub enum Key {
    /// (owner, ticket) -> State
    Card(Address, BytesN<32>),
    /// (owner, ticket, guardian) -> true
    Agreed(Address, BytesN<32>, Address),
}

#[contractevent]
pub struct Started {
    #[topic]
    pub owner: Address,
    pub ticket: BytesN<32>,
}

#[contractevent]
pub struct Stopped {
    #[topic]
    pub owner: Address,
    pub ticket: BytesN<32>,
}

#[contractevent]
pub struct Ran {
    #[topic]
    pub owner: Address,
    pub to: Address,
    pub moved: Vec<i128>,
}

#[contract]
pub struct Cards;

#[contractimpl]
impl Cards {
    /// Starts the clock of a card that has to wait. Anyone who holds the card can; the event lets the owner be warned.
    pub fn start(env: Env, owner: Address, ticket: BytesN<32>) {
        let key = Key::Card(owner.clone(), ticket.clone());
        match env.storage().persistent().get(&key) {
            Some(State::Stopped) => panic_with_error!(&env, Error::Stopped),
            Some(State::Started(_)) => {}
            None => {
                env.storage().persistent().set(&key, &State::Started(env.ledger().timestamp()));
                Started { owner, ticket }.publish(&env);
            }
        }
    }

    /// The owner kills a card for good, started or not.
    pub fn stop(env: Env, owner: Address, ticket: BytesN<32>) {
        owner.require_auth();
        // persistent on purpose: an expired entry is archived, never forgotten, so a stopped card cannot come back
        env.storage().persistent().set(&Key::Card(owner.clone(), ticket.clone()), &State::Stopped);
        Stopped { owner, ticket }.publish(&env);
    }

    /// A guardian agrees that this card may run. The card itself says whose word counts.
    pub fn agree(env: Env, guardian: Address, owner: Address, ticket: BytesN<32>) {
        guardian.require_auth();
        env.storage().persistent().set(&Key::Agreed(owner, ticket, guardian), &true);
    }

    pub fn state(env: Env, owner: Address, ticket: BytesN<32>) -> Option<State> {
        env.storage().persistent().get(&Key::Card(owner, ticket))
    }

    /// Which of these guardians have agreed
    pub fn agreed(env: Env, owner: Address, ticket: BytesN<32>, guardians: Vec<Address>) -> Vec<bool> {
        let mut out = Vec::new(&env);
        for g in guardians.iter() {
            out.push_back(env.storage().persistent().has(&Key::Agreed(owner.clone(), ticket.clone(), g)));
        }
        out
    }

    /// Runs the card. Returns what moved, in the order of `sweep`; a step that fails counts as nothing and does not stop the rest.
    pub fn run(env: Env, owner: Address, card: Card) -> Vec<i128> {
        owner.require_auth();
        if env.ledger().sequence() > card.until {
            panic_with_error!(&env, Error::Expired);
        }
        match env.storage().persistent().get(&Key::Card(owner.clone(), card.ticket.clone())) {
            Some(State::Stopped) => panic_with_error!(&env, Error::Stopped),
            Some(State::Started(at)) if env.ledger().timestamp() < at.saturating_add(card.wait) => {
                panic_with_error!(&env, Error::TooEarly)
            }
            None if card.wait > 0 => panic_with_error!(&env, Error::NotStarted),
            _ => {}
        }
        let agreed = Self::agreed(env.clone(), owner.clone(), card.ticket.clone(), card.guardians.clone());
        if (agreed.iter().filter(|a| *a).count() as u32) < card.need {
            panic_with_error!(&env, Error::NotEnoughGuardians);
        }
        let me = env.current_contract_address();
        for (token, spender) in card.cancel.iter() {
            let _ = token::Client::new(&env, &token).try_approve(&owner, &spender, &0, &0);
        }
        for (contract, function, args) in card.exits.iter() {
            let _ = env.try_invoke_contract::<Val, InvokeError>(&contract, &function, args);
        }
        let mut moved = Vec::new(&env);
        for (token, keep) in card.sweep.iter() {
            let t = token::Client::new(&env, &token);
            // nobody knows the balance when the card is signed, so the owner signs an approval to this contract, used and closed right here
            let opened = matches!(t.try_approve(&owner, &me, &i128::MAX, &card.until), Ok(Ok(())));
            let mut sent = 0;
            if opened {
                // asking for a balance fails when the owner has no trustline, which is normal for tokens listed ahead of time
                let held = t.try_balance(&owner).ok().and_then(|b| b.ok()).unwrap_or(0);
                let amount = held.saturating_sub(keep.max(0));
                if amount > 0 && matches!(t.try_transfer_from(&me, &owner, &card.to, &amount), Ok(Ok(()))) {
                    sent = amount;
                }
                // must succeed: `exits` lets anyone make this contract call a token, so an approval left open could be taken by a stranger
                t.approve(&owner, &me, &0, &0);
            }
            moved.push_back(sent);
        }
        // refusing undoes everything, the signature's use included, so a card sent when it cannot help is not used up
        if !card.sweep.is_empty() && moved.iter().all(|m| m == 0) {
            panic_with_error!(&env, Error::NothingMoved);
        }
        Ran { owner, to: card.to, moved: moved.clone() }.publish(&env);
        moved
    }
}

#[cfg(test)]
mod test;
