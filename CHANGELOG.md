# Changelog

What changed in each version of ScrapDeck. The app shows these notes when it updates the connector
in the game or when a new version is out, and each GitHub release uses its own section.

<!-- One "## <version> - <date>" section per version, newest first, matching "version" in
     app/package.json. Short lines starting with "- ", grouped under "### New", "### Changed" or
     "### Fixed". -->

## 0.8.1 - 2026-12-08

### New
- What's new: the connector update window and the Settings screen show what changed since the
  version you had.
- ScrapDeck tells you when a newer version is out on GitHub, with its notes and a download link
  (can be turned off in Settings).
- World backups: a Delete button on every copy.
- Mine compass: in the mines, the gems, Mining hub stations, elevators and structures show on your
  compass all the time, and Matrixium, Disconite, crystalium and coralium when you are near.
- Surface compass: the places around you (warehouses, ruins, camps, Growlabs…) show on your compass,
  up to a distance you choose.
- Unit spawner: baby Woc.

### Changed
- Super Hammer breaks every underground ore in one hit: coralium, aurumite, quartz and lemonium
  (and the piece they drop). Crystalium trees and Matrixium / Disconite deposits break apart on the
  first hit, as if hit by an explosion; then each piece breaks in one hit.
- Easy Prospector: 15 s per ore instead of 20 s.
- World backups: the list shows the last 30 copies instead of 10.

### Fixed
- Automatic backups no longer delete the copies made with "Back up now" (or before a restore):
  only older automatic copies are deleted.
- Super Hammer and Destructible bedrock together: the Super Hammer now always digs its full size,
  whichever was turned on first.

## 0.8.0 - 2026-11-24

- First public version.
