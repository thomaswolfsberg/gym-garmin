# gym-garmin

Lille funktion på Vercel, som træningsappen (https://thomaswolfsberg.github.io/gym/) bruger til at hente egne data fra Garmins personlige API. Garmins server kan ikke kaldes direkte fra en browser, så funktionen sender kaldet videre.

- `api/garmin.js`: tager imod nøgle og dato (POST), bytter nøglen til et adgangstoken hos Garmin og henter HRV, søvn, Body Battery og aktiviteter for datoen og dagen før. Garmins svar sendes uændret tilbage (som tekst). Intet gemmes eller logges af koden.
- Browsere kan kun kalde den fra https://thomaswolfsberg.github.io. Den henter kun fra en fast liste af Garmin-adresser.
- `vercel.json`: funktionen kører i Frankfurt (fra1).

Ingen nøgle eller data ligger i dette repo.
