extern crate std;
use super::*;
use soroban_sdk::{testutils::{Address as _, Ledger}, token::StellarAssetClient, vec, IntoVal};

struct T { env: Env, cards: Address, owner: Address, to: Address, usd: Address }
fn setup() -> T {
    let env = Env::default();
    env.mock_all_auths_allowing_non_root_auth();
    let usd = env.register_stellar_asset_contract_v2(Address::generate(&env)).address();
    let (owner, to) = (Address::generate(&env), Address::generate(&env));
    StellarAssetClient::new(&env, &usd).mint(&owner, &500);
    T { cards: env.register(Cards, ()), env, owner, to, usd }
}
impl T {
    fn c(&self) -> CardsClient<'_> { CardsClient::new(&self.env, &self.cards) }
    fn card(&self, wait: u64) -> Card {
        let e = &self.env;
        Card { to: self.to.clone(), cancel: vec![e], exits: vec![e], sweep: vec![e, (self.usd.clone(), 100)], wait, guardians: vec![e], need: 0, until: 1000, ticket: BytesN::from_array(e, &[7; 32]) }
    }
    fn has(&self, who: &Address) -> i128 { token::Client::new(&self.env, &self.usd).balance(who) }
    fn err(&self, card: &Card) -> Error { self.c().try_run(&self.owner, card).unwrap_err().unwrap().try_into().unwrap() }
}

#[test]
fn moves_all_but_what_is_kept_and_closes_every_approval() {
    let t = setup();
    let app = Address::generate(&t.env);
    let usd = token::Client::new(&t.env, &t.usd);
    usd.approve(&t.owner, &app, &300, &900);
    let mut card = t.card(0);
    card.cancel = vec![&t.env, (t.usd.clone(), app.clone())];
    assert_eq!(t.c().run(&t.owner, &card), vec![&t.env, 400]);
    assert_eq!((t.has(&t.owner), t.has(&t.to)), (100, 400));
    assert_eq!((usd.allowance(&t.owner, &app), usd.allowance(&t.owner, &t.cards)), (0, 0));
}

#[test]
fn a_waiting_card_needs_a_start_and_the_full_wait() {
    let t = setup();
    let card = t.card(3600);
    assert_eq!(t.err(&card), Error::NotStarted);
    t.c().start(&t.owner, &card.ticket);
    t.env.ledger().with_mut(|l| l.timestamp += 3599);
    t.c().start(&t.owner, &card.ticket); // starting twice does not move the clock
    assert_eq!(t.err(&card), Error::TooEarly);
    t.env.ledger().with_mut(|l| l.timestamp += 1);
    assert_eq!(t.c().run(&t.owner, &card), vec![&t.env, 400]);
}

#[test]
fn a_stopped_card_is_dead_for_good() {
    let t = setup();
    for (wait, started) in [(0, false), (3600, false), (3600, true)] {
        let mut card = t.card(wait);
        card.ticket = BytesN::from_array(&t.env, &[wait as u8 + started as u8; 32]);
        if started { t.c().start(&t.owner, &card.ticket); }
        t.c().stop(&t.owner, &card.ticket);
        t.env.ledger().with_mut(|l| l.timestamp += 7200);
        assert_eq!(t.err(&card), Error::Stopped);
        assert!(t.c().try_start(&t.owner, &card.ticket).is_err());
    }
    assert_eq!(t.has(&t.owner), 500);
}

#[test]
fn expired_and_empty_cards_are_refused() {
    let t = setup();
    let mut card = t.card(0);
    card.sweep = vec![&t.env, (t.usd.clone(), 500)];
    assert_eq!(t.err(&card), Error::NothingMoved);
    t.env.ledger().with_mut(|l| l.sequence_number = 1001);
    assert_eq!(t.err(&t.card(0)), Error::Expired);
}

#[test]
fn a_strangers_card_cannot_reach_someone_elses_money() {
    // `exits` makes this contract call anything. After the owner's card ran, a stranger tries to use this contract as spender of the owner's money.
    let t = setup();
    t.c().run(&t.owner, &t.card(0));
    let thief = Address::generate(&t.env);
    StellarAssetClient::new(&t.env, &t.usd).mint(&thief, &1);
    let mut card = t.card(0);
    card.to = thief.clone();
    card.ticket = BytesN::from_array(&t.env, &[9; 32]);
    card.sweep = vec![&t.env];
    card.exits = vec![&t.env, (t.usd.clone(), Symbol::new(&t.env, "transfer_from"), (t.cards.clone(), t.owner.clone(), thief.clone(), 50i128).into_val(&t.env))];
    t.c().run(&thief, &card);
    assert_eq!((t.has(&thief), t.has(&t.owner)), (1, 100));
}

#[test]
fn guardians_two_of_three_and_a_strangers_word_does_not_count() {
    let t = setup();
    let g: std::vec::Vec<Address> = (0..3).map(|_| Address::generate(&t.env)).collect();
    let mut card = t.card(0);
    card.guardians = vec![&t.env, g[0].clone(), g[1].clone(), g[2].clone()];
    card.need = 2;
    t.c().agree(&g[0], &t.owner, &card.ticket);
    t.c().agree(&Address::generate(&t.env), &t.owner, &card.ticket);
    assert_eq!(t.err(&card), Error::NotEnoughGuardians);
    t.c().agree(&g[2], &t.owner, &card.ticket);
    assert_eq!(t.c().agreed(&t.owner, &card.ticket, &card.guardians), vec![&t.env, true, false, true]);
    assert_eq!(t.c().run(&t.owner, &card), vec![&t.env, 400]);
}

#[test]
fn a_token_that_cannot_move_does_not_block_the_others() {
    let t = setup();
    let e = &t.env;
    let frozen = e.register_stellar_asset_contract_v2(Address::generate(e));
    frozen.issuer().set_flag(soroban_sdk::testutils::IssuerFlags::RevocableFlag);
    let sac = StellarAssetClient::new(e, &frozen.address());
    sac.mint(&t.owner, &50);
    sac.set_authorized(&t.owner, &false);
    let mut card = t.card(0);
    card.sweep = vec![e, (frozen.address(), 0), (t.usd.clone(), 0), (t.usd.clone(), 0)];
    assert_eq!(t.c().run(&t.owner, &card), vec![e, 0, 500, 0]);
}

/// Answers like a token whose owner has no trustline: approvals work, asking for the balance does not
#[contract]
struct NoTrustline;
#[contractimpl]
impl NoTrustline {
    pub fn approve(_env: Env, _from: Address, _spender: Address, _amount: i128, _until: u32) {}
    pub fn balance(_env: Env, _id: Address) -> i128 { panic!("no trustline") }
}

#[test]
fn a_token_the_owner_never_held_does_not_block_the_others() {
    let t = setup();
    let mut card = t.card(0);
    card.sweep = vec![&t.env, (t.env.register(NoTrustline, ()), 0), (t.usd.clone(), 0)];
    assert_eq!(t.c().run(&t.owner, &card), vec![&t.env, 0, 500]);
}
