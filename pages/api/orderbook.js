// pages/api/orderbook.js
// ─────────────────────────────────────────────────────────────────────────────
// HOW POLYMARKET BINARY MARKETS WORK (confirmed from UI screenshots):
//
//   Each market has TWO tokens: YES token and NO token.
//   The Order Book screen shows:
//     RED   rows (top, "Preguntas"/"Asks") = people SELLING NO
//                                          = YOU can BUY NO here  ← what we want
//     GREEN rows (bottom, "Ofertas"/"Bids") = people WANTING TO BUY NO
//                                           = NOT useful for buying
//
//   So to buy NO we need:  CLOB /book?token_id=<NO_TOKEN_ID>  → look at ASKS
//   The asks are sorted ascending by price (cheapest first).
//
// We receive the NO token ID from the frontend (stored in markets.js as noTokenId).
// ─────────────────────────────────────────────────────────────────────────────

const CLOB = 'https://clob.polymarket.com'

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*')
  res.setHeader('Cache-Control', 'no-store')

  if (req.method === 'GET') {
    const { tokenId } = req.query
    if (!tokenId) return res.status(400).json({ error: 'Missing tokenId' })
    try   { return res.status(200).json(await fetchNOBook(tokenId)) }
    catch (e) { return res.status(200).json(emptyBook(tokenId)) }
  }

  if (req.method === 'POST') {
    let body = req.body
    if (typeof body === 'string') { try { body = JSON.parse(body) } catch(_){} }
    const { tokenIds } = body || {}
    if (!Array.isArray(tokenIds) || !tokenIds.length)
      return res.status(400).json({ error: 'Missing tokenIds' })

    const results = {}
    // Fetch in parallel batches of 10
    for (let i = 0; i < tokenIds.length; i += 10) {
      await Promise.all(tokenIds.slice(i, i+10).map(async tid => {
        try   { results[tid] = await fetchNOBook(tid) }
        catch  { results[tid] = emptyBook(tid) }
      }))
    }
    return res.status(200).json(results)
  }

  return res.status(405).end()
}

// Fetch the NO token's order book and return the ASK side.
// ASKs on the NO token = people selling NO = you can BUY NO at those prices.
// This matches exactly the RED rows shown in Polymarket's Order Book UI.
async function fetchNOBook(noTokenId) {
  const r = await fetch(
    `${CLOB}/book?token_id=${encodeURIComponent(noTokenId)}`,
    { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(6000) }
  )
  if (!r.ok) throw new Error(`CLOB ${r.status}`)
  const data = await r.json()

  // ASKS on NO token = orders selling NO = you BUY here (RED in Polymarket UI)
  const asks = (data.asks || [])
    .map(o => ({ price: +o.price, size: +o.size }))
    .filter(o => o.price > 0 && o.size > 0)
    .sort((a, b) => a.price - b.price) // cheapest first (best for buyer)

  // Total USDC available across all ask levels
  const totalLiquidity = asks.reduce((s, o) => s + o.size, 0)

  // Best (cheapest) NO price available
  const bestNO = asks.length > 0 ? asks[0].price : null

  return {
    noTokenId,
    // The asks ARE the NO sell orders (red rows in Polymarket)
    noAsks:       asks,
    noLiquidity:  +totalLiquidity.toFixed(2),
    bestNO:       bestNO !== null ? +bestNO.toFixed(4) : null,
    hasLiquidity: asks.length > 0 && totalLiquidity >= 5,
    askCount:     asks.length,
  }
}

function emptyBook(tokenId) {
  return {
    noTokenId:    tokenId,
    noAsks:       [],
    noLiquidity:  0,
    bestNO:       null,
    hasLiquidity: false,
    askCount:     0,
  }
}
