// Garmin-forbindelse til træningsappen (https://thomaswolfsberg.github.io/gym/).
// Tager imod appens nøgle og en dato, henter dagens og gårsdagens data fra Garmins
// personlige API og sender Garmins svar uændret (som tekst) tilbage. Gemmer og logger intet.
const ORIGIN = 'https://thomaswolfsberg.github.io';
const GARMIN = 'https://personal.connectapi.garmin.com';
const TOKEN_PATH = '/personalapitoken-service/personal-api/personal-api-key/token';

const dayBefore = d => { const x = new Date(d + 'T12:00:00Z'); x.setUTCDate(x.getUTCDate() - 1); return x.toISOString().slice(0, 10); };

// Fast liste over de adresser, funktionen må hente fra (dato = valgt dag, forrige = dagen før).
const paths = (date, prev) => ({
  hrv_dato: `/hrv-service/hrv/${date}`,
  hrv_dagen_foer: `/hrv-service/hrv/${prev}`,
  soevn_dato: `/sleep-service/sleep/dailySleep?date=${date}`,
  soevn_dagen_foer: `/sleep-service/sleep/dailySleep?date=${prev}`,
  body_battery: `/wellness-service/wellness/bodyBattery/reports/daily?startDate=${prev}&endDate=${date}&chunks=96`,
  aktiviteter: `/activitylist-service/activities/search/activities?start=0&limit=20&startDate=${prev}&endDate=${date}`
});

const asBody = txt => { try { return JSON.parse(txt); } catch (e) { return txt; } };

module.exports = async function handler(req, res) {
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
  const date = b && typeof b.date === 'string' ? b.date : '';
  if (!key || key.length > 2000) return res.status(400).json({ fejl: 'nøgle mangler' });
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || isNaN(new Date(date + 'T12:00:00Z'))) return res.status(400).json({ fejl: 'dato' });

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

  const prev = dayBefore(date), p = paths(date, prev), out = {};
  await Promise.all(Object.entries(p).map(async ([name, path]) => {
    try {
      const r = await fetch(GARMIN + path, { headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(20000) });
      out[name] = { adresse: path, status: r.status, svar: await r.text() };
    } catch (e) {
      out[name] = { adresse: path, status: 0, svar: null, fejl: 'ingen forbindelse' };
    }
  }));
  res.setHeader('Cache-Control', 'no-store');
  return res.status(200).json({ hentet: new Date().toISOString(), dato: date, dagen_foer: prev, data: out });
};
