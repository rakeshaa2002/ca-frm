// Amount parsing for fast keyboard entry: "25000", "25,000", "1200*3+500", "2.5k", "1.2L".
export const toPaise = (rupees) => Math.round(Number(rupees || 0) * 100)
export const fromPaise = (p) => (p || 0) / 100

export function parseAmount(input) {
  if (input == null) return null
  let s = String(input).replace(/[,₹\s]/g, '').toLowerCase()
  if (!s) return null
  s = s.replace(/(\d+(?:\.\d+)?)(cr|k|l)/g, (_, n, u) => `(${n}*${u === 'k' ? 1e3 : u === 'l' ? 1e5 : 1e7})`)
  if (!/^[0-9+\-*/().]+$/.test(s)) return null
  let i = 0
  const peek = () => s[i]
  const expr = () => { let v = term(); while (peek() === '+' || peek() === '-') { const op = s[i++]; const r = term(); v = op === '+' ? v + r : v - r } return v }
  const term = () => { let v = factor(); while (peek() === '*' || peek() === '/') { const op = s[i++]; const r = factor(); v = op === '*' ? v * r : v / r } return v }
  const factor = () => {
    if (peek() === '(') { i++; const v = expr(); if (peek() !== ')') throw new Error('paren'); i++; return v }
    if (peek() === '-') { i++; return -factor() }
    const m = /^[0-9]*\.?[0-9]+/.exec(s.slice(i)); if (!m) throw new Error('num')
    i += m[0].length; return Number(m[0])
  }
  try {
    const v = expr()
    if (i !== s.length || !Number.isFinite(v)) return null
    return Math.round(v * 100) / 100
  } catch { return null }
}
