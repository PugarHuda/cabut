// An Atom feed of one account's cards being started, stopped or used. Any feed reader or automation tool can turn it into an alert.
import { Cabut } from "../sdk/index.js";

const TITLE = { started: "A card for your account was started. Stop it if you are fine.", stopped: "A card was stopped", ran: "A card was used" };
export default async function handler(req, res) {
  const owner = String(req.query.owner ?? "");
  if (!/^G[A-Z2-7]{55}$/.test(owner)) return res.status(400).send("Add ?owner= with an account address (G...).");
  try {
    const log = await new Cabut().activity(owner), site = `https://${req.headers.host}/mine.html?owner=${owner}`.replace(/[<>&"]/g, "");
    res.setHeader("content-type", "application/atom+xml; charset=utf-8"); res.setHeader("cache-control", "public, s-maxage=60");
    res.status(200).send(`<?xml version="1.0" encoding="utf-8"?>\n<feed xmlns="http://www.w3.org/2005/Atom"><title>Cabut cards of ${owner.slice(0, 6)}</title><id>urn:cabut:${owner}</id><link href="${site}"/><updated>${log[0]?.at ?? "2026-12-01T00:00:00Z"}</updated>${log.map((e) => `<entry><id>urn:cabut:${e.tx}:${e.what}</id><title>${TITLE[e.what] ?? "Card activity"}</title><updated>${e.at}</updated><link href="${site}"/></entry>`).join("")}</feed>`);
  } catch { res.status(502).send("The Stellar test network did not answer. Try again."); }
}
