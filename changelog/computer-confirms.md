### Added

- On a Mac, the review page takes your decisions with Touch ID, an Apple Watch or your Mac's password, with nothing to set up. Tick Approve, press the button and touch the sensor: your Mac's own window says what you're about to record. An agent can open the page, but it can't answer that window. If you enrolled a passkey, only the passkey confirms, as before. See [Reviewing on the page](docs/getting-started.md#reviewing-on-the-page).
- An open review page warns you when something else makes your Mac ask for an approval.
- `doctor` says whether the review page can ask for Touch ID. `SHORTS_NO_OWNER_PROMPT=1` turns that off.

### Changed

- After you confirm, the review page sends you back to your chat, or says what still waits for you: saving an edit to a script doesn't approve it. Once its server has stopped it says to ask for the page again.
- When a script, a draft, slides or a beat's image changes after you chose, the review page takes that choice back and says so, also after a reload. The text you typed stays.
- The page that makes a passkey says what a passkey is for, shows its two steps, and says whether the passkey was kept. When your browser or password manager can't save one, it says what to do instead.

### Fixed

- Approving a post that has its own brand on the review page approves that brand's voices. It approved the default brand's, so the voice-over was refused however often you approved it. If you approved such a post there, approve it once more.
- The review page checks everything a decision needs before it asks you to confirm, so you aren't asked and then refused.
