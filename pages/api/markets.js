// pages/api/markets.js
// Fetches today's football exact-score markets from Polymarket.
// IMPORTANT: Polymarket creates one binary YES/NO market per exact score
// (e.g. "Exact Score: Portugal 1-0 Nigeria?" is a separate market from
// "Exact Score: Portugal 1-1 Nigeria?"). We GROUP all of these by their
// parent event (the match) so the UI shows one card per match.

const GAMMA = 'https://gamma-api.polymarket.com'

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).end()
  try {
    const matches = await fetchGroupedMatches()
    return res.status(200).json({ markets: matches, ok: true, count: matches.length })
  } catch (err) {
    console.error('markets error:', err.message)
    return res.status(200).json({ markets: MOCK_MATCHES, ok: false, mock: true })
  }
}

async function fetchGroupedMatches() {
  const now   = new Date()
  const start = new Date(now.getTime() -  6 * 3600 * 1000).toISOString()
  const end   = new Date(now.getTime() + 48 * 3600 * 1000).toISOString()

  const url = `${GAMMA}/events?` + new URLSearchParams({
    active:       'true',
    closed:       'false',
    limit:        '200',
    tag_slug:     'soccer',
    end_date_min: start,
    end_date_max: end,
    order:        'endDate',
    ascending:    'true',
  })

  const r = await fetch(url, {
    headers: { Accept: 'application/json' },
    signal: AbortSignal.timeout(12000),
  })
  if (!r.ok) throw new Error(`Gamma /events: ${r.status}`)

  const events = await r.json()
  if (!Array.isArray(events)) throw new Error('Bad response')

  // Build one entry per EVENT (= one match), collecting all its
  // exact-score sub-markets as individual "outcomes"
  const matches = []

  for (const event of events) {
    const subMarkets = event.markets || []
    if (!subMarkets.length) continue

    // Collect all exact-score sub-markets for this event
    const scoreMarkets = []
    for (const m of subMarkets) {
      if (m.active === false || m.closed === true) continue
      const q = (m.question || '').toLowerCase()

      // Each sub-market is a binary YES/NO for one exact score
      // Question format: "Exact Score: Portugal 1 - 0 Nigeria?"
      // or: "Portugal 1 - 0 Nigeria (Exact Score)"
      const isExactScore = q.includes('exact score') || q.includes('correct score') ||
                           q.includes('final score')  || q.includes('score exactly')
      if (!isExactScore) continue

      // Extract the score string from the question
      // Patterns: "1 - 0", "1-0", "2 - 1", etc.
      const scoreMatch = (m.question || '').match(/(\d+)\s*[-–]\s*(\d+)/)
      const scoreName  = scoreMatch ? `${scoreMatch[1]}-${scoreMatch[2]}` : null

      // Get YES token ID (index 0 = YES in binary markets)
      let yesTokenId = null, noTokenId = null, yesPrice = 0
      try {
        const tokenIds = JSON.parse(m.clobTokenIds  || '[]')
        const prices   = JSON.parse(m.outcomePrices || '[]')
        const outcomes = JSON.parse(m.outcomes      || '[]')
        // outcomes[0] is usually "Yes", outcomes[1] is "No"
        const yesIdx = outcomes.findIndex(o => o.toLowerCase() === 'yes')
        const noIdx  = outcomes.findIndex(o => o.toLowerCase() === 'no')
        yesTokenId = tokenIds[yesIdx >= 0 ? yesIdx : 0] || null
        noTokenId  = tokenIds[noIdx  >= 0 ? noIdx  : 1] || null
        yesPrice   = parseFloat(prices[yesIdx >= 0 ? yesIdx : 0]) || 0
      } catch (_) {}

      scoreMarkets.push({
        marketId:   m.id,
        question:   m.question || '',
        scoreName,                // e.g. "1-0" (null if not parseable)
        yesTokenId,
        noTokenId,
        yesPrice,
        volume:     parseFloat(m.volume)    || 0,
        liquidity:  parseFloat(m.liquidity) || 0,
      })
    }

    if (!scoreMarkets.length) continue

    // Extract team names from event title or first sub-market question
    const title = event.title || scoreMarkets[0]?.question || ''
    // Try "Team A vs Team B" in the event title first
    const vsMatch = title.match(/^(.+?)\s+vs\.?\s+(.+?)(?:\s*[-–—:|(]|$)/i)
    // Fallback: look for team names around the score in the question
    let homeTeam = vsMatch ? vsMatch[1].trim() : ''
    let awayTeam = vsMatch ? vsMatch[2].trim() : ''

    // If teams not found from title, try from a sub-market question
    // e.g. "Exact Score: Portugal 1 - 0 Nigeria?"
    if ((!homeTeam || !awayTeam) && scoreMarkets[0]) {
      const q2 = scoreMarkets[0].question
      // "Exact Score: HOMETEAM X - Y AWAYTEAM?"
      const m2 = q2.match(/Exact Score:\s*(.+?)\s+\d+\s*[-–]\s*\d+\s+(.+?)[\?!]?$/i)
      if (m2) { homeTeam = m2[1].trim(); awayTeam = m2[2].trim() }
    }

    // Total volume and liquidity = sum of all sub-markets
    const totalVolume    = scoreMarkets.reduce((s, m) => s + m.volume,    0)
    const totalLiquidity = scoreMarkets.reduce((s, m) => s + m.liquidity, 0)

    matches.push({
      id:           event.id,
      eventId:      event.id,
      slug:         event.slug || String(event.id),
      title:        event.title || '',
      homeTeam,
      awayTeam,
      endDate:      event.endDate || '',
      startDate:    event.startDate || event.startTime || '',
      live:         event.live  || false,
      ended:        event.ended || false,
      volume:       totalVolume,
      liquidity:    totalLiquidity,
      url:          `https://polymarket.com/event/${event.slug || event.id}`,
      // The key difference: scoreMarkets is a flat list of binary markets,
      // one per possible exact score. The UI uses this to scan NO liquidity.
      scoreMarkets,
    })
  }

  return matches
}

// ── Mock data ─────────────────────────────────────────────────────────────────
const MOCK_MATCHES = [
  {
    id: 'mock-evt-1', slug: 'portugal-nigeria-wc2026',
    title: 'Portugal vs Nigeria', homeTeam: 'Portugal', awayTeam: 'Nigeria',
    endDate: new Date().toISOString(), live: true, ended: false,
    volume: 18500000, liquidity: 2400000,
    url: 'https://polymarket.com/event/portugal-nigeria-wc2026',
    scoreMarkets: [
      { marketId:'m1', question:'Exact Score: Portugal 1 - 0 Nigeria?', scoreName:'1-0', yesTokenId:'t10', noTokenId:'n10', yesPrice:0.18, volume:1898128, liquidity:240000 },
      { marketId:'m2', question:'Exact Score: Portugal 1 - 1 Nigeria?', scoreName:'1-1', yesTokenId:'t11', noTokenId:'n11', yesPrice:0.15, volume:2009693, liquidity:260000 },
      { marketId:'m3', question:'Exact Score: Portugal 0 - 3 Nigeria?', scoreName:'0-3', yesTokenId:'t03', noTokenId:'n03', yesPrice:0.03, volume:223919,  liquidity:30000  },
      { marketId:'m4', question:'Exact Score: Portugal 2 - 1 Nigeria?', scoreName:'2-1', yesTokenId:'t21', noTokenId:'n21', yesPrice:0.14, volume:4990057, liquidity:650000 },
      { marketId:'m5', question:'Exact Score: Portugal 1 - 3 Nigeria?', scoreName:'1-3', yesTokenId:'t13', noTokenId:'n13', yesPrice:0.04, volume:2007979, liquidity:260000 },
      { marketId:'m6', question:'Exact Score: Portugal 3 - 1 Nigeria?', scoreName:'3-1', yesTokenId:'t31', noTokenId:'n31', yesPrice:0.12, volume:5481436, liquidity:710000 },
      { marketId:'m7', question:'Exact Score: Portugal 3 - 2 Nigeria?', scoreName:'3-2', yesTokenId:'t32', noTokenId:'n32', yesPrice:0.05, volume:852426,  liquidity:110000 },
      { marketId:'m8', question:'Exact Score: Portugal 0 - 1 Nigeria?', scoreName:'0-1', yesTokenId:'t01', noTokenId:'n01', yesPrice:0.06, volume:676006,  liquidity:88000  },
      { marketId:'m9', question:'Exact Score: Portugal 0 - 2 Nigeria?', scoreName:'0-2', yesTokenId:'t02', noTokenId:'n02', yesPrice:0.04, volume:1912614, liquidity:248000 },
      { marketId:'m10',question:'Exact Score: Any Other Score?',         scoreName:null,  yesTokenId:'tOth',noTokenId:'nOth',yesPrice:0.12, volume:300832,  liquidity:39000  },
    ],
  },
  {
    id: 'mock-evt-2', slug: 'germany-curacao-wc2026',
    title: 'Germany vs Curaçao', homeTeam: 'Germany', awayTeam: 'Curaçao',
    endDate: new Date().toISOString(), live: false, ended: false,
    volume: 5200000, liquidity: 680000,
    url: 'https://polymarket.com/event/germany-curacao-wc2026',
    scoreMarkets: [
      { marketId:'g1', question:'Exact Score: Germany 1 - 0 Curaçao?', scoreName:'1-0', yesTokenId:'g10', noTokenId:'gn10', yesPrice:0.20, volume:800000, liquidity:104000 },
      { marketId:'g2', question:'Exact Score: Germany 2 - 0 Curaçao?', scoreName:'2-0', yesTokenId:'g20', noTokenId:'gn20', yesPrice:0.18, volume:950000, liquidity:124000 },
      { marketId:'g3', question:'Exact Score: Germany 3 - 0 Curaçao?', scoreName:'3-0', yesTokenId:'g30', noTokenId:'gn30', yesPrice:0.12, volume:700000, liquidity:91000  },
      { marketId:'g4', question:'Exact Score: Germany 2 - 1 Curaçao?', scoreName:'2-1', yesTokenId:'g21', noTokenId:'gn21', yesPrice:0.14, volume:750000, liquidity:98000  },
      { marketId:'g5', question:'Exact Score: Germany 0 - 0 Curaçao?', scoreName:'0-0', yesTokenId:'g00', noTokenId:'gn00', yesPrice:0.04, volume:200000, liquidity:26000  },
    ],
  },
]
