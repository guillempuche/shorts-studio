// The review page's HTML: a shell that loads the page's script and stylesheet, which
// apps/review-page builds into page.generated.ts. Every address in it is relative, so it works
// under the token's path. Until the script runs, or if it can't, the shell says how to decide in
// the terminal instead.

export { PAGE_CSS, PAGE_HASHES, PAGE_JS } from "./page.generated.ts";

export const PAGE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Review · shorts-studio</title>
<link rel="stylesheet" href="page.css">
<script src="page.js" defer></script>
</head>
<body>
<div id="root">
<main class="page">
<h1>Review</h1>
<p>Loading… If this stays, the page's script couldn't run here. Decide in your own terminal instead: <code>shorts-studio post show</code> lists what waits, and the commands it names record each decision.</p>
</main>
</div>
</body>
</html>
`;
