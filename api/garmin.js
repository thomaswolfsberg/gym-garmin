// Garmin-forbindelse til træningsappen (https://thomaswolfsberg.github.io/gym/).
// Tager imod appens nøgle og en dato, henter dagens og gårsdagens data fra Garmins
// personlige API og sender Garmins svar uændret (som tekst) tilbage. Gemmer og logger intet.
// Fra 17. dec. 2026 (trin 2) også en periode (fra–til, højst 14 dage) med ét token.
const ORIGIN = 'https://thomaswolfsberg.github.io';
const GARMIN = 'https://personal.connectapi.garmin.com';
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';

const dayBefore = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };
const addDay = (d, n) => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };
const isDate = d => typeof d === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d) && !isNaN(new Date(d + 'T12:00:00Z'));

// Fast liste over de adresser, funktionen må hente fra (dato = valgt dag, forrige = dagen før).
const paths = (date, prev) => ({
  hrv_dato: `/hrv-service/hrv/${date}`,
  hrv_dagen_foer: `/hrv-service/hrv/${prev}`,
  soevn_dato: `/sleep-service/sleep/dailySleep?date=${date}`,
  soevn_dagen_foer: `/sleep-service/sleep/dailySleep?date=${prev}`,
  body_battery: `/wellness-service/wellness/bodyBattery/reports/daily?startDate=${prev}&endDate=${date}&chunks=96`,
  aktiviteter: `/activitylist-service/activities/search/activities?start=0&limit=20&startDate=${prev}&endDate=${date}`
});

// Periode (trin 2): aktiviteter hentes side for side (højst 5 sider à 50).
const SIDE = 50, MAX_SIDER = 5;
// Funktionen stopper i tide før Vercels grænse på 300 sek. og sender det, den nåede.
const FRIST_MS = 240000;

const asBody = txt => { try { return JSON.parse(txt); } catch (e) { return txt; } };

module.exports = async function handler(req, res) {
  const t0 = Date.now();
  const origin = req.headers.origin;
  if (origin === ORIGIN) {
    res.setHeader('Access-Control-Allow-Origin', ORIGIN);
    res.setHeader('Vary', 'Origin');
  }
  if (req.method === 'OPTIONS') {
    if (origin !== ORIGIN) return res.status(403).end();
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    res.setHeader('Access-Control-Max-Age', '600');
    return res.status(204).end();
  }
  if (origin !== ORIGIN) return res.status(403).json({ fejl: 'origin' });
  if (req.method !== 'POST') return res.status(405).json({ fejl: 'metode' });

  let b = req.body;
  if (typeof b === 'string') { try { b = JSON.parse(b); } catch (e) { b = null; } }
  const key = b && typeof b.key === 'string' ? b.key.trim() : '';
  if (!key || key.length > 2000) return res.status(400).json({ fejl: 'nøgle mangler' });
  const periode = !!(b && (b.fra !== undefined || b.til !== undefined));
  const date = b && typeof b.date === 'string' ? b.date : '';
  const fra = b && b.fra, til = b && b.til;
  if (periode) {
    if (!isDate(fra) || !isDate(til) || til < fra) return res.status(400).json({ fejl: 'periode' });
    if ((new Date(til + 'T12:00:00Z') - new Date(fra + 'T12:00:00Z')) / 864e5 > 13) return res.status(400).json({ fejl: 'periode for lang' });
  } else if (!isDate(date)) return res.status(400).json({ fejl: 'dato' });

  // Nøglen byttes til et adgangstoken (gemmes ikke).
  let token;
  try {
    const t = await fetch(GARMIN + TOKEN_PATH, { method: 'POST', headers: { Authorization: 'ApiKey ' + key }, signal: AbortSignal.timeout(20000) });
    const txt = await t.text();
    if (t.status === 401 || t.status === 403) return res.status(401).json({ fejl: 'nøgle afvist', garminStatus: t.status });
    if (!t.ok) return res.status(502).json({ fejl: 'fejl hos Garmin', garminStatus: t.status });
    // Svarets format er ikke dokumenteret her: ren tekst eller JSON med tokenet i et af de kendte felter (gæt).
    const j = asBody(txt);
    token = typeof j === 'string' ? j.trim() : (j && (j.access_token || j.accessToken || j.token)) || '';
    if (!token) return res.status(502).json({ fejl: 'intet token fra Garmin', garminStatus: t.status });
  } catch (e) {
    return res.status(502).json({ fejl: 'ingen forbindelse til Garmin' });
  }

  const hent = async path => {
    try {
      const r = await fetch(GARMIN + path, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(20000) });
      return { adresse: path, status: r.status, svar: await r.text() };
    } catch (e) {
      return { adresse: path, status: 0, svar: null, fejl: 'ingen forbindelse' };
    }
  };
  res.setHeader('Cache-Control', 'no-store');

  if (!periode) {
    const prev = dayBefore(date), p = paths(date, prev), out = {};
    await Promise.all(Object.entries(p).map(async ([name, path]) => { out[name] = await hent(path); }));
    return res.status(200).json({ hentet: new Date().toISOString(), dato: date, dagen_foer: prev, data: out });
  }

  // Periode: Body Battery i ét kald, aktiviteter side for side, HRV og søvn én dato ad gangen.
  const out = { hentet: null, fra, til, body_battery: null, aktiviteter: [], dage: {}, ufaerdig: false };
  out.body_battery = await hent(`/wellness-service/wellness/bodyBattery/reports/daily?startDate=${fra}&endDate=${til}&chunks=96`);
  for (let s = 0; s < MAX_SIDER; s++) {
    const r = await hent(`/activitylist-service/activities/search/activities?start=${s * SIDE}&limit=${SIDE}&startDate=${fra}&endDate=${til}`);
    out.aktiviteter.push(r);
    let n = -1;
    try { const a = JSON.parse(r.svar); if (Array.isArray(a)) n = a.length; } catch (e) {}
    if (r.status !== 200 || n < SIDE) break;
    if (s === MAX_SIDER - 1) out.ufaerdig = true;
  }
  for (let d = fra; d <= til; d = addDay(d, 1)) {
    if (Date.now() - t0 > FRIST_MS) { out.ufaerdig = true; break; }
    const [hrv, soevn] = await Promise.all([hent(`/hrv-service/hrv/${d}`), hent(`/sleep-service/sleep/dailySleep?date=${d}`)]);
    out.dage[d] = { hrv, soevn };
  }
  out.hentet = new Date().toISOString();
  return res.status(200).json(out);
};
