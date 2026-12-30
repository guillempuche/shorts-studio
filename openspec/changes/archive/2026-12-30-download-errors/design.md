# Design

## Context

yt-dlp's own errors print no cookie, password or signed link: read in its source, and seen in runs with made-up secrets. A connection error is different. Its text comes from the network library underneath, which can print the whole link.

## Decisions

- **Hide the secret parts where the lines are read** (`errorLines`), so both downloads and any later one are covered.
- **Hide by shape, not by name:** everything after a `?`, rather than a list of parameter names that platforms change.
- **Keep folders,** such as the browser's cookie folder: it's the user's own, and what they need to fix it.
- **No audio after a finished download is its own message.** yt-dlp's lines are then warnings at most.

## Risks

- A secret in a link's path, after a `#`, or in a login with a raw `/` or space isn't hidden. Such a login isn't a valid address, and no error seen printed the others.
- A link whose video is named after the `?` (`watch?v=…`) loses that in the lines. The message starts with the link the user gave, or the collection's folder.
