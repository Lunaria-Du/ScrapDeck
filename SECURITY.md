# Security policy

## What ScrapDeck does on your computer

- It copies a mod loader (`vcruntime140_1.dll`) and the ScrapDeck connector into the game's
  `Release` folder. The original game file is kept next to it, and can be restored from ScrapDeck.
- The connector only listens on **127.0.0.1** (your own computer), never on your network, and only
  accepts commands that carry ScrapDeck's security token.
- It never changes the game's own scripts or data files.
- The optional AI log assistant (off until you add a key) sends log lines to **Google Gemini**,
  with your own API key: the connector log, the mod loader log, the error lines of the game log, the
  list of connector files and the last lines of ScrapDeck's own log. Your user name and Steam ID are
  removed first. The key is stored in ScrapDeck's local database, encrypted with your system's
  keyring when one is available (Windows, most Linux desktops); otherwise it is stored as plain text
  in that file (`scrapdeck.db` in ScrapDeck's data folder).
- It reads your saves and blueprints, and writes only to its own folders, to the blueprints you
  edit, and to a save you choose to restore (a copy of the current state is made first).

## Reporting a vulnerability

Please **do not open a public issue** for a security problem.
Use GitHub's private reporting instead: **Security** tab of this repository → **Report a vulnerability**.

Include what you found, how to reproduce it, and which version you used. You will get an answer as
soon as possible. This is a hobby project, so please allow a few days.

## Supported versions

Only the latest release gets security fixes.
