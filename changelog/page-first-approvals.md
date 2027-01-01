### Changed

- When a decision is yours, your agent now sends you to the review page first: to approve a script, review a draft or slides, or pick a look or another image. Before, it mostly gave you a terminal command, which left you stuck if you only chat with it. The command still comes along as the other way. Where the page can't confirm with Touch ID, your Mac's password or a passkey, and over SSH, you still get only the command.
- Your agent hears of your decision even when you're quicker than it is, and knows to look again when you decided in the terminal instead. `review serve` and a `review wait` that runs out now say what to do next.
- `post history` says how to pick another image (`pickSteps`).
- An agent's next steps say which decision they ask for (`decision`).

### Fixed

- A run on a post with no script asks your agent to save one. It used to ask you to approve a script that wasn't there.
- `review serve` refuses a post that doesn't exist. It used to open an empty page.
- When you edited `script.md` by hand, your agent now saves it before it asks you to approve it. Neither the review page nor `script approve` takes it until then.
- When an approved script is too long for a platform, the warning asks whether you want it shorter. It used to give a command that approved the same script again.
- On a Mac that can't ask for Touch ID or a password, one command no longer checks that several times.
