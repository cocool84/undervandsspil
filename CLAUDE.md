# Akvariet (Undervandsspil)

Et magisk 3D-undervandsakvarium til småbørn (ca. 2–5 år) på **iPad 10. generation i Safari** (også som hjemmeskærm-app). Børnene kan ikke læse, så der må **ingen tekst** være i brugerfladen: kun ikoner, farver, bevægelse og lyd. Alt reagerer på berøring, og knapperne er store.

Der er **tre verdener**, som man vælger imellem med verdensknappen (den folder tre bobler ud, én for hver verden):
- **Koralrevet** med små fisk.
- **Det åbne hav** med store dyr: delfin, haj, spækhugger og hval.
- **Delfinbugten**, set fra siden med skærmen delt ved vandlinjen (himmel, sol og en ø med fyrtårn foroven, klart vand forneden). Her trykker man ikke: man **trækker og kaster** delfiner, legetøj og små fisk med rigtig fysik. Skyer og en måge drysser ting ned, delfinerne puffer bolden op igen, springer gennem ringe, man hænger op i luften, og tager en lille fisk fra fingeren. Alle tre trin er færdige, se "Delfinbugten" under beslutninger.

- Live: https://cocool84.github.io/undervandsspil/ (GitHub Pages fra `main`).
- Repoet er **offentligt** og må kun indeholde kode, så der må ingen personlige oplysninger om familien stå her.

## Arbejdsgang ved ændringer

1. Lav ændringen. Kode og kodekommentarer skrives på engelsk og i samme stil som den omgivende kode.
2. Kør `npm test`. Alle tests skal bestå i alle fire projekter.
3. Kør `npm run sw`. Det skriver fil-listen og en versions-hash ind i `sw.js`, og **skal** gøres før hver commit, ellers får brugerne en forældet cache.
4. Commit direkte på `main` med en dansk commit-besked, som slutter med `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
5. `git push`, og vent på Pages-buildet:
   ```bash
   gh api repos/cocool84/undervandsspil/pages/builds/latest
   ```
6. Røgtest den live URL: ingen konsolfejl, og `VERSION` i den live `sw.js` er den nye.

Brugeren tester på den rigtige iPad. Ydelse og berøringsfølelse på enheden kan ikke afgøres herfra.

## Underagenter

Fire projektagenter i `.claude/agents/`. Hver har sin egen model og indsats:

| Agent | Model / indsats | Bruges til |
|---|---|---|
| `test-runner` | haiku / low | Kører `npm test` eller udvalgte tests. Rapporterer kun tal og fejl. Redigerer aldrig. |
| `Explore` | sonnet / medium | Erstatter den indbyggede. Finder filer og forklarer sammenhænge, read-only. |
| `plan-reviewer` | opus / high | Gennemgår en plan op mod koden. Rapporterer konkrete fund, ikke ros. |
| `visual-reviewer` | opus / high | Ser skærmbilleder med frisk blik: komposition, knapper, søde og tydelige figurer, fejl. |

`.claude/` er git-ignoreret, så agenterne ligger kun lokalt og skal oprettes igen på en ny maskine.

Arbejdsgang:
- **Fulde testkørsler** køres altid via `test-runner` i baggrunden. Hovedsessionen redigerer ikke i `src/` imens.
- **Kortlægning af kode før en plan** sker via `Explore`, gerne flere parallelt.
- **Hver plan** gennemgås af `plan-reviewer`, før den sendes til brugeren. Fundene, og hvad der blev gjort ved dem, står i planen.
- **Efter hvert byggetrin** gennemgår `visual-reviewer` skærmbillederne, før rapporten skrives, **og igen efter rettelserne** (brugerens krav: den skal se det, der faktisk afleveres). Den får kun stierne og det, der skal ses, ikke hvordan det blev lavet. Er hovedsessionen og `visual-reviewer` uenige, står det i rapporten.
- **Selve koden** skrives i hovedsessionen.
- **Model til næste trin:** hovedsessionens model kan kun brugeren skifte (med `/model`). Øverst i hver plan og rapport står derfor "Næste trin bør køre på: …":
  - **Fable** til planlægning, ny mekanik, fysik, shadere og svære fejl.
  - **Opus** til små rettelser, justeringer efter iPad-test, tests og dokumentation.

## Kommandoer

```bash
npm run serve        # python3 -m http.server 8765 --bind 127.0.0.1 (Playwright genbruger den)
npm test             # Playwright: webkit + chromium × liggende 1180×820 + stående 820×1180, iPad-UA, touch
npx playwright test -g "fish factory" --project=webkit-landscape   # én test, ét projekt
npm run sw           # opdatér sw.js (fil-liste + VERSION)
npm run icons        # PNG-ikoner ud fra icons/icon.svg
npm run listen       # lytteprøve af bugtens lyde → listen/*.m4a (git-ignoreret)
```

- **Projekterne:** WebKit ligger tættest på Safari. Chromium bruges til ægte multitouch og træk via CDP `Input.dispatchTouchEvent`; de tests springes over i WebKit.
- **Lav fps i Chromium:** headless Chromium renderer i software, så lav fps og nedskalering der er forventet og ikke en fejl.
- **Skærmbilleder:** havner i `tests/shots/<projekt>/` (git-ignoreret). Se dem kritisk efter visuelle ændringer.
- **Fuld kørsel:** tager godt en time (59 min før trin 3 af bugten, mere med trin 3). Kør den i baggrunden og rediger ikke filer i `src/` imens, for testene henter modulerne fra dev-serveren.
- **Ustabil test (hold øje):** "when nobody touches for a while, a fish comes to the glass to say hello" fejlede **én gang** i `chromium-portrait` den 19. december 2026, i den fulde kørsel før commit `6ad74a5` (ventetiden på 4 s løb ud, uden fejlmeddelelse fra appen). Den bestod tre gange i træk alene lige efter og i den næste fulde kørsel (før commit `44a50a0`). Intet i den ændring rørte revets idle-besøg, så den blev regnet for tilfældig (software-renderet Chromium sidst i en lang kørsel). **Fejler den igen, skal den undersøges** og ikke bare køres om: se på `idleVisit` i `main.js` (kræver 14 s uden berøring og 16 s siden sidste besøg) og testens 4 s.
- **Maskinbelastning (hold øje):** i den fulde kørsel før trin 3-commit'en (19. december 2026) kørte WebKit liggende i en periode på 30 fps, så "with two and with three worlds in memory the bay costs no more than on its own" fejlede på kvalitetstrinnet (3 → 5 i stedet for 2). Alene bestod den tre gange i træk med 60 fps og trin 2. Lad ikke andre tunge ting køre på maskinen under en fuld kørsel; fejler den alene, er det en rigtig fejl.
- **Gamle gemte data (`tests/fixtures/before-sea/`):** rigtige filer fra versionen før havet (commit `15bed80`). De er lavet ved at lege med den gamle version og må **ikke** genskabes eller rettes.
  - `storage.json` er det, den gamle version gemte i localStorage.
  - `akvariet-2026-10-04.json` er dens gem-kopi-fil.
  
  Testene sikrer, at begge stadig hentes rigtigt. Ændres gemme-formatet igen, så læg nye filer ved siden af, lavet med den version, der kommer før ændringen.
- **Referencebilleder (`tests/fixtures/before-bay/`):** forventede billeder af revet og havet (dag og nat, WebKit og Chromium, liggende), taget i frosset tilstand (`?freeze`) *før* Delfinbugten ændrede de fælles shadere. Testen "the reef and the sea look exactly as before the bay" sammenligner pixel for pixel med nul tolerance og kører i hver `npm test`.
  - Udgangspunktet er commit `54a08fb` plus fryse-flaget, dvs. commit `b5883b273c7abd83eaca012a166f00dd236117d3`.
  - Billederne **må genskabes**, når Playwright eller browserne opdateres og tegner en smule anderledes, men **kun ud fra den commit, aldrig ud fra en nyere version**. Ellers ville testen bare bekræfte, hvad koden gør nu.
  - Sådan genskabes de (port 8765 skal være fri, for ellers genbruger Playwright en kørende dev-server med den *nye* kode):
    ```bash
    git worktree add /tmp/akvariet-before-bay b5883b273c7abd83eaca012a166f00dd236117d3
    (cd /tmp/akvariet-before-bay && npm ci && npx playwright test -g "exactly as before the bay" --update-snapshots)
    cp -R /tmp/akvariet-before-bay/tests/fixtures/before-bay/. tests/fixtures/before-bay/
    git worktree remove --force /tmp/akvariet-before-bay
    ```
  - De er **forventede billeder, ikke inputdata** som `before-sea`. Ændres revet eller havet senere *med vilje*, flyttes sammenligningstesten til et **nyt referencesæt**, lavet fra versionen lige før den ændring (egen mappe, og dens udgangs-commit skrives her). Det gamle sæt må derefter ikke længere testes mod.
  - Lærestreg: selv en ændring, der matematisk er en identitet (at gange tangens toppunkter med en `modelMatrix`, der er enhedsmatricen), flyttede enkelte pixels. Stol på testen, ikke på regnestykket.
- **Test-hooks:**
  - `window.__aq`: `ready`, `perf()`, `fish()`, `bubbles()`, `whatIsAt(x, y)`, `snapshotStats()`, `capture()` (næste frame som PNG), `things()` (alt, der kan trækkes i bugten) og `sky()` (bugtens skyer og måge på skærmen). De gælder altid den verden, der vises. `perf()` viser også antal byggede verdener, geometrier, teksturer og shader-programmer.
  - `__aq.app` giver adgang til alt internt, fx `world` (den viste verden, `kind` = `'reef'` | `'ocean'` | `'bay'`), `worlds`, `population`, `populations.reef`/`.ocean`, `switchWorld(kind)`, `hud` (`menuOpen`), `factory`, `parent` og `audio`.
  - I bugten: `__aq.app.world` har `physics`, `water`, `toys`, `dolphins` (og `dolphin`, den første), `fishes`, `leavers`, `rings`, `show` (instruktøren), `gull`, `clouds`, `play`, `stats`, `view` (billedets kanter på legeplanet), `inner` (de bløde kanter), `feed()`, `launchGull(dir)`, `addFish(x, y)` og `setAuto(on)`.
  - **`world.setAuto(false)` slår alt det fra, der sker af sig selv i bugten** (mågens ur, delfinernes egne spring, deres puf til bolden, spring gennem ringe, fisketagning og ringenes gliden til et springbart sted). En ring, en finger har hængt op, bliver hængende; der er bare ingen, der springer. Testene gør det i `openBay`, så de kun ser det, de selv gør. En ny test, der åbner bugten på anden vis, skal også gøre det, ellers ændrer en ting fra mågen antal og id'er.
  - `__aq.app.audio.analyze()` renderer alle lyde offline og måler dem.

## URL-flag (`src/config.js`)

| Flag | Virkning |
|---|---|
| `?debug` | Overlay med fps, tier og draw calls (virker også på iPad'en) |
| `?debug=depth` | Viser dybdebufferen |
| `?quality=N` | Lås kvalitetstrin 0–5 |
| `?simslow=N` | Busy-wait N ms pr. frame (tester nedskalering) |
| `?fill=N` | N malede testfisk i stedet for de egne (højst 25 i revet, 8 store dyr i havet). **Gemmes aldrig.** Bruges til ydelsesmåling: `?fill=25&debug` og `?ocean&fill=8&debug` |
| `?ocean` | Start i det åbne hav |
| `?bay` | Start i Delfinbugten |
| `?tune=navn:tal,…` | Prøv andre fysiktal i bugten for ét besøg, fx `?bay&tune=gravity:18,throwScale:1.2`. Gemmes aldrig. Kun navne og intervaller fra `LIMITS` i `src/bay/tuning.js`; alt andet ignoreres. Med `?debug` vises de ændrede tal |
| `?freeze=N` | Præcis N faste skridt på 1/60 s, derefter står billedet stille (uden dither-støj). Til pixel-sammenligning i testene |
| `?fishgrid`, `?fishgrid=eyes` | QA-gitter med alle former, mønstre og øjne |
| `?fishgrid=animals`, `?fishgrid=animals2` | QA-gitter med de fire store dyr (2: med mønstre og andre øjne). Åbner havet |
| `?seed=N` | Anden opbygning af revet |
| `?night` | Start om natten |
| `?autostart` | Spring startboblen over (tests) |
| `?nosw` | Ingen service worker |
| `?nantest` | Tegner NaN/Inf-pixels (tester beskyttelsen) |

## Arkitektur

ES-moduler uden bundler. Three.js **0.186.1** ligger i `vendor/three/` (låst version, kun de filer der bruges) og hentes via import map i `index.html`. Én `WebGLRenderer` og én WebGL-kontekst. Der er fire scener: revet, havet, bugten og fiskefabrikken.

- `src/main.js`: wiring, start og loop. Desuden:
  - Skift mellem akvarium og fabrik (`app.view`, og `app.busy` under boble-overgangen).
  - Skift mellem verdenerne (`app.switchWorld`, `buildWorld`, `enterWorld`). `enterWorld` sætter også kameraets visning, `U.uSurfaceY` og `U.uAir`.
  - Idle-besøg og callbacks for lyd og effekter (`wire(world)` pr. akvarium).
- `src/core/`:
  - `renderer.js`: composer-kæden RenderPass (HalfFloat og DepthTexture på *begge* ping-pong-targets) → UnrealBloomPass → `finalpass.js`.
  - `finalpass.js`: ringe fra berøring, dybdeskarphed, farvekorrektion, vignet, Khronos PBR Neutral tonemap, sRGB og dithering. Erstatter OutputPass.
  - `camera.js`: framing i landskab og portræt, dykket ved start og `bounds` for fiskene. `setView('bay')` giver bugtens visning fra siden (øjet lige over vandet, 2° nedad), og `plane0` er hele billedets kanter på planet `z = 0`.
  - `quality.js`: tiers ud fra et pixelbudget og en EMA af frametiden.
  - `uniforms.js`: delte uniforms `U` og dag/nat-paletten.
- `src/glsl/common.js`: fælles GLSL (`PRELUDE`): støj, vandfarve og tåge, `softShade`, caustics og `aqSafe`. `aqAir(wpos)` er 1 over vandlinjen i en verden med luft (`uAir = 1`, kun bugten): dér er der ingen vandtåge og intet lysnet.
- `src/world/`: baggrund, sand (`sandHeight` bruges til at placere alt), caustics-RT, lysstråler, overflade, sten, tang, koraller og anemoner, kisten, krabben, vandmænd, søstjerne-tittebøh (`starfish.js`) og store bobler man kan poppe (`bigbubbles.js`).
  - `world.js` bygger og opdaterer **revet** og har `pickables`.
  - `ocean.js` bygger og opdaterer **det åbne hav**: lys sandbund, der falder ud i det dybe, det sunkne skib (`ship.js`), gyldenbrun tangskov, grå sten, havbund med søvifter og søpindsvin (`createSeabed` i `corals.js`) og sildestimen.
  - Begge har de samme dele (`scene`, `school`, `fx`, `bubbles`, `food`, `treasure`, `starfish`, `bigBubbles`, `pickables`, `seaweed.clusters`, `update`, `applyTier`). Derfor virker berøring, knapper og fabrik i begge.
- `src/bay/`: **Delfinbugten**.
  - `bay.js`: verdenen `Bay` (`kind: 'bay'`). Den har `scene`, `update` og `applyTier` som de andre, men ingen `School`. Den styrer også, hvem der er her (delfiner, fisk, legetøj), kast og grib, skyernes gaver og mågens last.
  - `water.js`: bølgesimuleringen (128 søjler: fjeder mod hvile, koblet til naboerne, svamp i enderne, rolig dønning og den store vaske-væk-bølge). Ren JS uden Three.
  - `tuning.js`: **alle justerbare fysiktal ét sted** (`TUNE`): øverst tyngde, kastekraft, greb, plaskstørrelse, kanter og grænsen mellem tryk og træk; derefter bølger, legetøjets vægt og delfinens spring. Alle andre filer læser fra `TUNE`, når de skal bruge et tal (aldrig når et modul indlæses), så `?tune` virker. Ren JS uden Three og uden `location`.
  - `physics.js`: legemer af cirkler, tyngdekraft, opdrift, vandmodstand, sammenstød, de bløde kanter og fingerens greb. Fast skridt 1/120 s, højst 6 pr. frame. Ren JS uden Three, så den kan afprøves i Node.
  - `things.js`: badebold, gummiand og bøje (farver bagt ind i toppunkterne, ét fælles materiale).
  - `dolphin.js`: en delfin, en `Fish` (form 4) drevet via `fish.display()`, plus dens vilje (svømme, vende, springe, saltomortale, spurte hen under en bold).
  - `swimmers.js`: de små fisk (revfisk i lille størrelse med egen fysik og vilje).
  - `rings.js`: de tre ringe (model, legeme, svæv). `show.js`: instruktøren, der bestemmer, hvem der springer hvornår (ringe i rækkefølge, fisk fra fingeren), og som rydder op, når nogen forsvinder.
  - `gull.js`: mågen (én lille model, der skjules mellem flyvningerne). `clouds.js`: hvor skyerne er lige nu (samme regnestykke som i shaderen), så en finger kan ramme dem.
  - `play.js`: berøring (grib, træk, kast, tryk, også på sky og måge).
  - `watermesh.js`: havet ud mod horisonten og den gennemsigtige "forrude" under bølgelinjen.
  - `scenery.js`: himmel, sol/måne, skyer, ø med fyrtårn, sandbund, sten og tang.
- `src/particles/`: GPU-partikler med startdata i instance-attributter og bevægelsen i shaderen: bobler, fx (hjerter, stjerner, glimmer, konfetti), plankton, skygger og sildestimen (`sardines.js`: 140 små fisk, der løber hver sin bane om stimens midte og spredes af `scare(p)`). CPU-simuleret: foder og skattens perler.
- `src/fish/`:
  - `dna.js`: DNA, startfisk og personlighed ud fra seed.
  - `geometry.js`: én geometri pr. form, alle dele i ét draw call med en fælles UV-layout til maleriet.
  - `animals.js`: de fire store dyr (former 4–7). Kroppen er bygget af profilkurver, finner og luffer har lidt tykkelse, og de bruger samme UV-layout og samme shader som fiskene.
  - `material.js`: fiske-shaderen med analytiske øjne.
  - `fish.js`: bevægelse, animation og tilstande, plus `display()` til fabrikken.
  - `school.js`: boids, picking og ind/ud-svømning.
  - `population.js`: hvem der bor i hvert akvarium (`REEF` og `SEA`). Bestanden findes fra start, og fiskene kommer ind, når akvariet bygges (`attach`).
  - `testfish.js`: testfiskene til `?fill`.
- `src/factory/`:
  - `factory.js`: fabrikkens logik med 5 trin, tryllestav og slip ud.
  - `studio.js`: fabrikkens scene med baggrund, sand og bobler.
  - `painter.js`: fingermaling med raycast → UV på et lærred på 512×256 i to lag.
- `src/ui/`: HUD, startboble, fabrikkens knapper, forældrehjørnet, boble-overgangen og alle ikoner (`icons.js`, inline SVG).
- `src/audio/`: `synth.js` (alle lyde som rene opskrifter), `ambience.js` (havlyd og spilledåse), `engine.js` (lydkæde, stemmeloft, oplåsning) og `analysis.js` (offline-måling til testene).
- `src/storage.js` gemmer i localStorage. `src/backup.js` håndterer gem/hent kopi som fil (med både revets og havets egne dyr). `src/interact.js` styrer berøring i akvariet. `sw.js` er service workeren.

### Vigtige mønstre

- **Delte uniforms:** alle materialer er egne `ShaderMaterial` med `withShared()`, som deler *referencer* til `U`. Fabrikken bytter lyset ud med `inStudio(material)`, så den altid ses i dagslys og uden tåge.
- **Fisk:** én draw call pr. fisk. Geometrien deles pr. form, og malerierne har samme UV-layout på alle fire former, så et maleri følger med, når formen skiftes. u går fra snude til hale, og v er spejlet, så begge sider viser maleriet. Finnerne tager farven fra kroppens kant.
- **`setState(state, data)`** kopierer `data` ind på fisken. Brug **aldrig** et metodenavn som nøgle (fx `trickName`, ikke `trick`).
- **NaN/Inf-beskyttelse:** `aqSafe()` sidder på bloom-passets high-pass-input og på alle `tDiffuse`-læsninger i FinalPass, så én dårlig pixel aldrig kan gøre skærmen sort. Den må ikke fjernes. Nul-normaler i geometrien bliver saneret.
- **Tal i Float32-buffere:** sammenlign med den værdi, der faktisk står i bufferen (se `Bubbles.spawn` og `isAlive`).
- **Tre verdener:**
  - Hver verden har sin egen scene og bygges først, når der er brug for den. Alle besøgte verdener bliver liggende i hukommelsen (brugerens valg): en verden, der ikke vises, tegnes og opdateres ikke.
  - Bugten har ingen `School`. `main.js`, `interact.js` og `debug.js` forgrener derfor på `world.school`, `world.play` og `world.feed`. En ny verden bygges, mens boble-overgangen holder skærmen dækket (`BubbleWipe.play` venter på et promise), og shaderne kompileres i ventetiden.
  - `setTerrain(kind)` bestemmer, hvilken havbund `sandHeight` beskriver. `setPalette(kind)` styrer vandets farver og lys.
  - Lysnettet (caustics) deles af alle verdener og fabrikken.
- **Bugtens fysik:**
  - Koordinater: vandlinjen er `y = 0`, legeplanet `z = 0`. Sandbunden og de bløde kanter regnes ud fra, hvad kameraet ser (`Bay.layout`), så de passer i begge retninger.
  - Koblingen mellem legemer og bølger skal være dæmpet: et legeme, der synker i, *løfter* vandet omkring sig, og bølgemodstanden er stærk ved rolig gyngen og svag ved høj fart. Ellers holder de hinanden i gang for evigt (prøvet). `lift` og `resist` i `tuning.js` er valgt med margin.
  - Skal et tal i `tuning.js` flyttes eller koden omkring det skrives om, så bevis, at opførslen er uændret: kør den samme faste scene i Node før og efter (ca. 2.000 `physics.substep`) og sammenlign alle positioner bit for bit. Testenes tolerancer er for brede til det.
  - Delfinen vender i vandet ved at blive spejlet i fysikken, mens drejningen kun *vises* (rundt mod barnet). I luften planlægges saltomortalen igen i hver frame, så den altid lander med snuden først.
  - Tangens shader ser bort fra `modelMatrix`. Bugten flytter derfor ikke tangen med havbunden, men planter den i den rigtige højde (`setBayFloor` i `sand.js`, `plantWeed` i `scenery.js`) og igen (samme planter), når bundens højde ændres. Det sker kun, når iPad'en drejes, ikke ved hvert besøg.
  - Testen "ten times round the three worlds" skifter rundt 10 gange og kræver, at geometrier, teksturer og shader-programmer ikke vokser efter første runde (67 / 29 / 68 med alle tre verdener bygget).
- **Gemning:** nøglen `undervandsspil.v1` = `{v:1, settings:{night, muted, volume, ambience, world}, fish:[DNA], sea:[DNA], draft}`. `fish` er revets egne fisk, `sea` havets egne dyr, og `world` er den verden, man var i sidst (`'reef'`, `'ocean'` eller `'bay'`). Bugten gemmer intet selv: dens delfiner er de op til tre nyeste egne delfiner i `sea` (plus havets startdelfin, når der er færre end tre), og legetøj og småfisk starter forfra hver gang. Malerier gemmes som JPEG data-URL i 512×256. Ved fuld kvote bliver malerierne mindre, og som sidste udvej mister de ældste deres maleri. En fisk går aldrig tabt.
  - Data og kopi-filer fra før havet (uden `sea` og `settings.world`) hentes uændret: fiskene kommer i revet, og havet starter med sine fire dyr. En kopi-fil hentet i havet sender stadig revets fisk hjem til revet.
- **DNA:** `{id, born, kind:'design'|'wand'|'starter', shape 0–7, color, pattern 0–3 (ingen, striber, prikker, regnbue), eyes 0–3 (store, søvnige, glade, googly), glow, seed, paint, color2}`. Formerne er 0–3 for revets fisk (rund, lang, trekant, kuglefisk) og 4–7 for havets dyr (delfin, haj, spækhugger, hval).

## Beslutninger truffet undervejs

- **Byggetrin:** projektet er bygget i 6 trin (scene → fisk → interaktioner → fabrik → lyd → polering) med test på iPad'en efter trin 1–3. Alle trin er færdige.
- **PWA:** manifest, rigtigt apple-touch-icon og service worker, så appen virker helt offline efter første besøg.
  - Produktion henter fra cachen først, localhost fra netværket først (`ignoreSearch`).
  - Service workeren gemmer **kun appens egne filer** (listen `ASSETS`: siden, ikonerne, `src/` og `vendor/`). Andet på sitet, fx `tests/` med referencebillederne, gemmes aldrig, heller ikke hvis det hentes gennem siden (`OWN` i `sw.js`, og en test holder øje).
  - En ny version, der kommer mens startboblen vises, giver genindlæsning med det samme. Under leg venter den til næste start.
- **Lyd og fuldskærm på iOS:** lyden låses op af startboblen. Fuldskærm forsøges kun på `pointerup`/`touchend` med 800 ms spærring mod dobbelt forespørgsel. Safaris fuldskærms-X sidder øverst til venstre, så tandhjul og hjem-knap sidder til **højre**.
- **Kvalitet:**
  - iPad 10 starter på **tier 2** (DPR 1,5).
  - På iPad går den aldrig over starttrinnet, fordi mislykkede opgraderinger gav synlige hak.
  - Nedskalering ved under 55 fps i 1,5 s. Flere frames over 250 ms i træk giver 2 trin ned.
  - Budget: højst 90 draw calls og 250.000 trekanter.
  - Med 25 malede fisk er tallene 44 draw calls og cirka 191.000 trekanter.
  - Målt på den rigtige iPad 10 (3. oktober 2026): `?fill=25` gav 60 fps på tier 2.
  - Havet med 8 malede dyr (`?ocean&fill=8`) bruger cirka 25 draw calls og 118.000 trekanter. Det er ikke målt på iPad'en endnu.
  - Bugten bruger 21 draw calls og cirka 65.000 trekanter (med de tre ringe fra trin 3; før dem 18 og 61.000), med 8 stykker legetøj 26 draw calls og cirka 71.000 trekanter. Tallene er de samme, når revet og havet også er bygget (målt i testene). Med alle hjemme (3 malede delfiner, 8 stykker legetøj, 6 fisk og mågen med last): 38 draw calls og cirka 110.000 trekanter; det er ikke målt på iPad'en endnu. Målt på den rigtige iPad 10 (19. december 2026, før ringene) med alle tre verdener bygget: 60 fps på tier 2, 18 draw calls og 61.000 trekanter.
- **Bestand:**
  - **8 startfisk** og **højst 25 fisk** i alt.
  - Når der mangler plads, svømmer først en startfisk ud, så den ældste tryllestavsfisk, så den ældste designede fisk. Egne fisk, der skubbes ud, slettes.
  - Fisk vinker farvel og svømmer ud til siden. Startfisk svømmer ind igen fra siden.
- **Øjne:** flade og sænket ned i hovedet. Googly-øjne har samme størrelse, og hver pupil ruller for sig. Søvnige og glade øjne skal være tydeligt åbne.
- **Det åbne hav** (brugerens valg: det åbne hav frem for ishavet):
  - Dybblåt, klart vand, en sandbund der falder ud i det dybe, et venligt sunket skib med skat, tangskov, grå sten og en sildestime.
  - **Én af hver til at starte med:** delfin, haj, spækhugger og hval. Der er højst **8 dyr**, og startdyrene svømmer ud først, ligesom i revet.
  - **En ny delfin i et fuldt hav skubber den ældste egne delfin ud** (brugerens regel), uanset om den er malet eller tryllet, og uanset om den nye laves i bugten eller i havet. En haj, spækhugger eller hval forsvinder kun, hvis der ingen anden egen delfin er; så gælder den almindelige regel (ældste tryllestavsdyr, derefter ældste designede). Det nye dyr selv skubbes aldrig ud (`makeRoom(newcomer)` i `population.js`).
  - Delfin, spækhugger og hval slår med halen op og ned (vandrette halefinner). Hajen slår fra side til side.
  - Artstegninger (hvide maver, spækhuggerens pletter, hajens gæller, hvalens stribede strube) ligger under barnets egen maling.
  - Tryk på et dyr giver et trick og dyrets egen sang. Hvalen puster en fontæne af bobler, og hajen siger "nom nom".
  - Tryk på skibet: det gynger, koøjerne blinker, klokken ringer, og der kommer skat ud (højst hvert 3,5 s).
  - Tryk på sildestimen: den spredes og samler sig igen. Delfinen og spækhuggeren drøner også selv igennem den nu og da.
- **Delfinbugten** (trin 1: vand, fysik, træk og kast; trin 2: leg uden mål):
  - **Alt trækkes og kastes.** Fingeren griber det nærmeste inden for en rundhåndet radius, tingen følger fingeren i en stiv, dæmpet fjeder og får fingerens fart ved slip (højst 24 enheder/s). Op til 5 greb ad gangen. Et kort tryk giver et hop.
  - **Bløde kanter et stykke inde på skærmen** (brugerens krav), så ting sjældent kommer helt ud, hvor iPad'ens systembevægelser tager over: 6 % af bredden i siderne, 9 % fra toppen, og sandbunden ligger 11,5 % over bunden (`edge…` i `tuning.js`). Et greb følger kun fingeren ind til kanten. Toppen er en pude uden tilbageslag.
  - **Foderknappen lader nyt legetøj falde ned fra himlen** (brugerens valg), højst 8 stykker. Er bugten fuld, ruller en stor bølge ind og tager de 3 ældste.
  - **Bølgen tager aldrig noget, en finger holder** (brugerens krav): den vælger de ældste blandt de frie, slipper en udvalgt ting, der bliver grebet undervejs, og er alt grebet, kommer der hverken bølge eller nyt legetøj.
  - **Op til 3 delfiner:** børnenes egne delfiner fra havet, de nyeste først (efter `born`), og havets startdelfin fylder en plads, når der er færre end 3 egne. De svømmer igennem hinanden (samme `group` i fysikken) i hver sin bane og springer ikke samtidig. En ny delfin dumper ned fra himlen; en, der skal ud, svømmer ud til siden.
  - **Kast og grib:** en bold, der falder ned i nærheden af en delfin, puffes op igen med næsen (`updateCatch` og `nudge` i `bay.js`). Højst 3 puf i træk; et greb eller tryk fra et barn starter forfra. Kun bolden puffes. Delfinen når den kun, hvis den er tæt nok på (spurt 9 enheder/s), og en delfin, der holdes, springer eller er i luften, puffer ikke. Puffet sætter boldens fart direkte og slår det almindelige sammenstød mellem de to fra i 0,25 s, ellers ville bolden blive skubbet to gange.
  - **Skyer kan trykkes:** skyen klemmes sammen, og en ting falder ud under den: legetøj og fisk på skift, så længe der er plads til legetøj, derefter kun fisk. Skyer starter aldrig bølgen. Trykker man hurtigere end hvert 0,35 s, eller er der trængsel af fisk på vej ud, regner det bare dråber. En finger på en sky betyder skyen, medmindre fingeren virkelig er på en ting (det, der lige er faldet ud, er stadig tæt på).
  - **Små fisk** (delfinerne tager dem kun fra fingeren, se nedenfor): revfisk i lille størrelse (`fishLength`, ca. en tredjedel af en delfin), højst 6. Kommer der en syvende, svømmer den ældste, som ingen holder, ud til siden. De, der er på vej ud (`leavers`), kan ikke gribes. Delfinerne gør ikke noget ved fiskene (at tage en fisk fra fingeren er trin 3).
  - **Mågen** flyver over ca. 8 s efter ankomst og derefter hvert 25.–45. s, lavt på himlen (under solens skær og langt fra skærmens top), med legetøj eller en fisk i næbbet, og taber det over vandet. Et tryk forskrækker den, og den slipper straks. Den kan ikke trækkes og starter aldrig bølgen.
  - **Fiskefabrikken laver kun delfiner i bugten** (se "Fiskefabrikken"). Fabriksknappen ligger over det dybe vand nederst til højre og kan rammes ved et uheld; brugeren har besluttet, at den ikke får nogen særregel, før det er prøvet på iPad'en.
  - **Lyd:** eksisterende opskrifter (`splash`, `bloop`, `plop`, `boing`, `tock`, `puff`, `animalTune`, `fishTune`, `whoosh`, `harp`, `goodbye`). Dertil bugtens egne lyde: bølgebrus og mågens kald (se "Lyd"). Spring gennem en ring giver `harp` (en tone højere for hver ring), og showets jubel er `fanfare`.
  - **Tre ringe** (trin 3) flyder oprejst i bugten fra start. De er deres egen klasse med egne id'er (`ring-0` …), tæller ikke blandt de 8 stykker legetøj og vaskes aldrig væk. Ringen ses som en høj oval (drejet lidt mod barnet), med forreste halvdel foran delfinen og bageste bagved.
  - **En ring svæver kun, når en finger slipper den roligt i luften** (brugerens regel): fart under `ringCalm` (3 enheder/s) og mindst `ringClear` (0,4) over vandet. Kastes den, trykkes en flydende ring, eller skubbes den op af noget, følger den almindelig fysik og plasker ned. Et tryk på en ring, der allerede hænger, lader den hænge. Grebet af en finger er den aldrig "svævende".
  - **Springet:** den nærmeste frie delfin tager tilløb (ned og bagud, egen tilstand `'show'`) og springer i en bue, der topper midt i ringen. Farten sættes i det øjeblik, den er fri af vandet, ud fra hvor den er (`Dolphin.launch`), så springet er ens ved høj og lav billedhastighed, og den styrer en smule i luften. Efter springet daler ringen ned og flyder (brugerens valg: ét spring pr. løft).
  - **Show:** flere hængende ringe tages i rækkefølge fra venstre; med flere delfiner skiftes de. Efter den sidste kommer jublen (`fanfare`, hjerter, konfetti). En ring glider selv ned til højst `jumpMaxY` (4,2) og mindst `jumpRoom` (2,6) fra kanterne. Kan ingen springe, daler den ned efter `ringPatience` (15 s) eller tre forbiere.
  - **En fisk fra fingeren:** holdes en lille fisk over vandet, springer en delfin op og tager den ud af hånden. Det er **den ene bevidste undtagelse fra "en finger vinder altid"**. Delfinen dykker med fisken og slipper den fri under vandet (brugerens valg: ingen bliver spist). Fisken er uden for fysikken, mens den bæres, tæller stadig blandt de seks og kan ikke gribes. Gribes delfinen, slipper den fisken straks.
  - **Oprydning:** `show.forget(delfin)` og `show.reset()` kaldes, når man kommer til bugten, ved `setAuto(false)`, og hver gang en delfin fjernes eller sendes ud. Glemmes det ét sted, ender en fisk uden for fysikken for altid.
  - **Ringens fysik:** en lille kugle i top og bund, en tung bund som køl og en flydekugle i midten med `ghost: true` (kun opdrift: intet støder sammen med den). `ghost` er en tilføjelse til `physics.js`, som alle legemer bruger; den faste scene i Node var bit-ens før og efter.
  - **At gribe en ring:** den har sin egen træfform (`Ring.hit`, den tegnede oval med hul) og sit eget gribepunkt (`pickAt`, midten), ellers ville en finger i hullet ramme skyen bagved.
- **Skift mellem verdenerne** (verdensknappen, der folder ud):
  - Knappen sidder nederst til venstre ved siden af dag/nat, samme sted i alle tre verdener, og viser tre små bobler. Før gik den i ring (rev → hav → bugt), så man ikke kunne komme direkte fra revet til bugten.
  - Ét tryk folder tre bobler på 116 px ud i en **lav række lige over de tre knapper** med squash & stretch: rev (fisk ved koral), hav (hval) og bugt (delfin ved fyrtårn), fra venstre. Den verden, man er i, har en gylden ring. Et tryk på en anden boble går direkte dertil.
  - Rækken ligger dybt i bugtens vand, langt under vandlinjen, hvor legetøjet flyder. Først var boblerne en søjle over knappen; den gik op gennem vandlinjen og dækkede bolden.
  - **I bugten vinder legetøjet over en boble** (brugerens ønske: et barn, der rækker ud efter bolden, må ikke skifte verden): ligger der legetøj, noget en finger holder, eller noget i luften eller ved overfladen lige under fingeren, folder menuen sammen, og fingeren griber tingen (`BayPlay.wins`, `onYield` i `hud.js`). Det, der svømmer under vandet (delfiner, fisk), vinder ikke: rækken ligger i deres svømmebane, og boblerne ville blive svære at ramme.
  - Menuen folder sammen igen ved tryk udenfor, ved et nyt tryk på knappen eller efter 5 s. Et tryk udenfor virker samtidig på det, man trykkede på, så foder, dag/nat og fabrik altid er ét tryk.
  - Foldet sammen er boblerne `visibility: hidden` og tager ingen tryk (de ligger ellers over sandet og bugtens legetøj). Et nyt tryk på knappen inden for 350 ms efter åbning ignoreres (små fingres dobbelttryk).
  - **Menuens kode må aldrig bruge `Math.random` eller spille lyd, før et barn trykker.** `Hud` oprettes, før den første verden bygges, og før/efter-testen mod `before-bay` bruger en seedet `Math.random`: ét ekstra tilfældigt tal på startvejen ville forskyde alt i revet og havet.
  - Knapperne er HTML oven på lærredet og er derfor ikke med i referencebillederne (`__aq.capture()` tager kun lærredets pixels).
  - Lyd: kun eksisterende opskrifter (`plop` × 3 ved udfoldning, `puff` ved sammenfoldning, `boing` på den markerede boble).
  - Boble-overgangen dækker skiftet. Derefter dykker kameraet ned i det nye vand, og en beboer svømmer hen og siger hej.
  - I bugten sænker kameraet sig i stedet ned fra himlen til vandlinjen.
  - Appen husker, hvilken verden man var i sidst.
- **Fiskefabrikken:** fem trin med kun ikoner: form, maling, mønster, øjne og en stor grøn slip-ud-knap. Kladden huskes.
  - **Åbnes den fra havet, laver den store dyr** (brugerens valg): formvalget viser de fire dyr, og dyret svømmer ud i havet.
  - **Åbnes den fra bugten, laver den kun delfiner** (brugerens valg): formtrinnet og tilbage-pilen til det er væk, den begynder ved maling, og tryllestaven giver en delfin. Delfinen gemmes i havets liste `sea`, dumper ned i bugten fra himlen og svømmer stille ind i havet. Kladdens egen form røres ikke (`Factory.only` og `kept`): en kuglefisk-kladde fra revet er stadig en kuglefisk bagefter.
  - **`Factory` oprettes, før den første verden bygges, og bruger tilfældige tal** (en kladde og én fisk). Dens konstruktør må ikke komme til at bruge flere eller færre, ellers forskydes før/efter-testen af revet og havet.
  - Kladden følger med mellem akvarierne: samme farver og maleri på det tilsvarende dyr eller den tilsvarende fisk (form ± 4).
  - Et stort dyr læner ryggen lidt mod barnet i fabrikken, så de vandrette halefinner kan ses.
  - **Tryllestaven** laver en tilfældig fisk med ét tryk og springer til slip-ud-trinnet. Selve udsætningen kræver ét tryk mere.
  - **Farveklatter:** den *første* klat farver hele fisken. De næste vælger penselfarven, så man kan male gule striber på en blå fisk. Et ekstra tryk på den valgte klat hælder farven ud over hele fisken igen. Strøgene ligger i et lag over grundfarven.
  - **I male-trinnet er hver finger en pensel.** Strøget maler, når fingeren er over fisken, også hvis det startede ved siden af. Fisken drejer ikke en piruet, når man går ind i male-trinnet.
  - **Lys og scene:** studielys via `inStudio`, bloom-styrke 0,18 og ingen dybdeskarphed.
  - **Drejning:** fisken vender sig næsten forfra ved øjne-trinnet.
- **Nat og lyd:** dag/nat og lyd til/fra huskes til næste gang.
- **Forældrehjørnet:** tandhjulet kræver 3 sekunders tryk. Der er skydere til lydstyrke og havlyd, gem/hent kopi og slet egne fisk med ✓/✗. Slet og gem/hent kopi gælder begge akvarier.
  - **Skyderne er egne pointer-styrede komponenter** (`Slider` i `ui/parent.js`), ikke `<input type=range>`. Siden blokerer `touchmove` for at undgå zoom og scroll, og det forhindrer iPad'ens indbyggede skydere i at blive trukket (kun tryk virkede). Mens man trækker, høres en blød tone, der stiger med lydstyrken. Indstillingen gemmes, når fingeren slipper.
  - **Gem kopi:** iOS' delingsark ("Gem i Filer") eller en download.
  - **Hent kopi:** filen tjekkes felt for felt. Kun `data:image/jpeg|png` accepteres som maleri. Fisk, man ikke har i forvejen, svømmer hjem, og 25-grænsen gælder stadig. I `?fill`-tilstand er hent kopi slået fra.
- **Polering:**
  - Store bobler man kan poppe (to ud af tre har en overraskelse: hjerter eller glimmer).
  - En søstjerne kigger op ved hvert 3. tryk i sandet (2., 5., 8. …) og vinker.
  - Fingersporet er et regnbuebånd, der spiller toner efter fingerens højde.
  - Efter cirka 14 s uden berøring svømmer en fisk hen til glasset og hilser.

## Lyd: brugerens ønsker (skal overholdes)

- **Aldrig høj eller skarp lyd.** Alt er blødt og syntetiseret med Web Audio.
- **Lydkæde:** buses → master → lowpass 7 kHz → blød limiter.
- **Skala:** alle tonehøjder ligger i **C-dur pentatonisk** (`noteFreq`), så alt, der spilles samtidig, klinger godt.
- **Havlyden skal ligge et godt stykke under effekterne.** Efter børnenes test var den for høj, og den er sænket cirka 6–8 dB. Den må ikke drive limiteren.
- **Ingen stemme-agtig eller summende syntese.** Det gamle formant-"fnis" ved tryk på en fisk var irriterende. Lyde skal være charmerende og musikalske:
  - blød "boble-marimba"
  - slide-whistle-glid
  - spilledåse
  - harpe
- **Fisk:** hver fisk har sin egen stemme (store fisk synger dybere). Hurtige gentagne tryk giver kun én blød tone.
- **Maling:** brugeren fandt det tidligere stø-sus ved hvert penselstrøg irriterende. I stedet spiller `paintNote` en blød, glasagtig tone højst hvert 0,3 s og først efter cirka 40 px fingerbevægelse. Tonerne vandrer op og ned i skalaen fra penselfarvens egen tone, så maling lyder som en langsom lille melodi. Støj må ikke bruges til maling.
- **Havets dyr** synger hver sin lille melodi (`animalTune`):
  - delfinen: glade fløjt ("wii-wii-wiii!")
  - hajen: et venligt "da-dum … da-dum, da-da-da — ting!"
  - spækhuggeren: et legende "wuu-huu!"
  - hvalen: en langsom, dyb sang
  
  Dertil kommer hvalens bløde pust (`spout`), skibsklokken (`bell`) og en fjern hval i havets baggrundslyd cirka hvert halve minut (`whaleCall`, lige til at ane under havets brus).
- **Temamelodi:** `theme` spiller en kort, hyggelig vals på cirka 5 s, når startboblen popper og kameraet dykker. Melodien ligger på boble-marimba med spilledåse en oktav over og bløde akkorder (C | G | Am | C), og den slutter med en harpe og bobler. Den startes via `audio.whenRunning()`, fordi lyden på iOS kan være ved at starte lige efter første tryk. Kommer lyden ikke i gang inden for 2 s, springes melodien over.
- **Automatisk tjek:** `tests/aquarium.spec.mjs` → "every sound is soft". Målingen er A-vægtet med en lille højttalers bas-rolloff, se `src/audio/analysis.js`.
  - hver opskrift: peak ≤ −6 dBFS og diskantandel over 5 kHz < 0,12
  - hver effekt (undtagen `whoosh`) mindst **8 dB** over havlydens højeste øjeblik om dagen
  - om natten og i havet mindst 5 dB over
  - havlyden: peak ≤ −18 dBFS, også i det åbne hav
  - spilledåsen om natten og hvalerne i havet: højst 4 dB over dagens havlyd
- **Lytteprøve:** Claude kan ikke selv høre lydene. Når lyde ændres, renderes en lytteprøve offline gennem den rigtige lydkæde (OfflineAudioContext i en browser → WAV → `afconvert -f m4af -d aac` → m4a), som brugeren kan høre. `tools/listen.mjs` (`npm run listen`) gør det for bugtens lyde og lægger filerne i `listen/`. **Nye lyde skal brugeren høre, før de kommer i spillet**: de slås fra med en konstant (som `BAY_SOUNDS`), indtil der er sagt ja.
- **Bugtens egne lyde (tændt 19. december 2026, `BAY_SOUNDS` i `src/config.js`):** bølgebrus (bølger hvert 5.–8. s i bugtens baggrund, mens undervandsdronen, vaskelyden og boblerne skrues ned) og måge (`gull`), plus en fjern måge i baggrunden. Brugeren valgte **måge B** (`flute: true`, nu standard: lavere, langsommere, med et blødt marimba-anslag; `flute: false` er den rene slide-whistle, måge A). Brugeren vurderer dem i den samlede iPad-test; konstanten slukker dem igen med én linje. Bølgebrusets støj laves først, når bugten høres første gang, aldrig ved start.

## Praktiske tips

- Brug absolutte stier i shell-kommandoer, ikke `cd`.
- Dev-serveren kan startes via `.claude/launch.json` (navn `akvariet`) eller med `npm run serve`.
- Nye filer i `src/` kommer først med i offline-cachen efter `npm run sw`.
- Tjek visuelle ændringer i begge retninger (1180×820 og 820×1180) og om natten.

<!-- claude-reflect: learned rules (saved from the band; edit freely) -->
## Learned rules
- The test-runner agent may write full test output only to a log file under git-ignored test-results/, must never modify other files, and must report the log path.
<!-- end claude-reflect -->
