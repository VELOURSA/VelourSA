const SUPABASE = "https://ndofkmyxzjaexanocfpn.supabase.co";

export default async (req) => {
  const fail = (error, status = 400) => Response.json({ error }, { status });
  if (req.method !== "POST") return fail("Method not allowed", 405);
  const { YOCO_SECRET_KEY, SUPABASE_SECRET_KEY } = process.env;
  if (!YOCO_SECRET_KEY || !SUPABASE_SECRET_KEY) return fail("Payments not set up", 500);
  try {
    const { bag = {}, customer = {} } = await req.json();
    const buyer = {};
    for (const k of ["name", "email", "phone", "address"]) {
      buyer[k] = String(customer[k] || "").trim().slice(0, 200);
      if (!buyer[k]) return fail("Missing " + k);
    }
    const db = (path, init = {}) => fetch(`${SUPABASE}/rest/v1/${path}`, {
      ...init, headers: { apikey: SUPABASE_SECRET_KEY, "Content-Type": "application/json" },
    });
    // Prices come from the database, never from the shopper's browser.
    const res = await db("products?select=id,name,price");
    if (!res.ok) return fail("Products unavailable", 502);
    const items = (await res.json())
      .map((p) => ({ name: p.name, price: Math.round(Number(p.price) * 100), qty: Number(bag[p.id]) }))
      .filter((i) => Number.isInteger(i.qty) && i.qty > 0 && i.qty <= 20);
    const amount = items.reduce((n, i) => n + i.price * i.qty, 0);
    if (amount < 200) return fail("Bag is empty or below R2");

    const ref = "VB-" + crypto.randomUUID().slice(0, 8).toUpperCase();
    const site = new URL(req.url).origin;
    const pay = await fetch("https://payments.yoco.com/api/checkouts", {
      method: "POST",
      headers: { Authorization: `Bearer ${YOCO_SECRET_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({
        amount, currency: "ZAR",
        successUrl: `${site}/?paid=1`, cancelUrl: `${site}/`, failureUrl: `${site}/`,
        metadata: { orderRef: ref },
        lineItems: items.map((i) => ({ displayName: i.name, quantity: i.qty, pricingDetails: { price: i.price } })),
      }),
    });
    const checkout = await pay.json();
    if (!pay.ok || !checkout.redirectUrl) return fail("Yoco declined the request", 502);

    const saved = await db("orders", {
      method: "POST",
      body: JSON.stringify({ ref, checkout_id: checkout.id, total: amount / 100, items, ...buyer }),
    });
    if (!saved.ok) return fail("Order could not be saved", 502);
    return Response.json({ url: checkout.redirectUrl });
  } catch {
    return fail("Something went wrong", 500);
  }
};
