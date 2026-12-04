# Validator Atlas verification · 2026-12-04

This report covers the standalone Validator Atlas prototype at source revision `a75681bd62319f1bdf5b9254604c96a486297919`. The build and all four tests in that revision passed. The rebuilt Worker matched the saved release artifact byte for byte.

## Registry data

At 08:47 UTC the public Monad Tech registry and MonadInfra both reported observations from 08:40:05 UTC. The complete sets of validator IDs, stakes in wei, consensus membership, compliance status, countries and cities agreed on both networks.

| Network | Validators | Validators mapped by the prototype | stale | refreshFailed |
| --- | ---: | ---: | --- | --- |
| Mainnet | 231 | 205 | false | false |
| Testnet | 287 | 237 | false | false |

## Test coverage

The audit introduced one change at a time in isolated copies of the prototype. The counts measure how many of the selected changes the four tests shipped with the prototype detected.

| Component | Mutations tried | Detected |
| --- | ---: | ---: |
| Model, search and stake calculations | 25 | 10 |
| Fallback data parser | 41 | 3 |
| Worker routes and cache | 18 | 0 |
| Browser interface and map | 15 | 0 |
| **Total** | **99** | **13** |

Additional model and parser checks, together with the original tests, detected all 66 selected mutations in those components. Separate Worker checks detected all 18 selected Worker mutations. The existing browser smoke check detected 5 of the 15 client mutations. Browser checks on seven widths from 320 to 1440 pixels confirmed the normal validator search and BeeHive #279 card layout.

## Findings in the audited revision

- Concurrent refreshes can replace a newer snapshot with older data. Cache updates need to preserve the newest validated observation.
- An incomplete stake record can prevent startup or leave counts from different snapshots on screen. Validate a whole snapshot and calculate its summary before replacing the current view.
- The fallback parser needs stronger checks for duplicate IDs, addresses and timestamps. The API also needs to recompute freshness as cached observations age.
- Map coordinates need independent loading and retry. Cross-tab favorites, keeping a selected city in view at high zoom, and retaining keyboard focus after refresh also need regression coverage.

## Resolution verified on 2026-12-04

The nine findings from the prototype audit were addressed in release 2, source revision `d54548d968671d70afb3e34e99a85c25f11718eb`. The shipped Worker was rebuilt from the saved source. The full suite passed 36 tests, including browser checks at seven viewport widths. The suite also detected 18 targeted mutations of the corrected behavior.

- The cache preserves the newest verified publication across overlapping requests and recomputes freshness at read time. Verification of an identical publication clears failure flags. API HEAD responses have an empty body.
- Both sources and the browser validate complete snapshots before updating. An invalid refresh retains a consistent view and retries. The raw parser rejects duplicate or negative validator IDs, malformed addresses, fractional timestamps and conflicting timestamp formats.
- Map coordinates load independently and retry after failure. The selected city stays visible when zoomed, background refresh preserves keyboard focus, and simultaneous favorites saved in different tabs persist.
- At 12:28 UTC the deployed atlas matched the source by ID, stake, location, consensus and compliance status for all 287 testnet and 231 mainnet records. The testnet observation was at 12:25:05 UTC and the mainnet observation at 12:25:15 UTC. Both responses reported `stale=false` and `refreshFailed=false`. A 390 px browser check confirmed BeeHive #279 and network switching on the deployed version.
