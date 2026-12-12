// Starts the review page in the element the server's HTML gives it. Rendered only in the browser,
// so Base UI's inline styles are set through the DOM, which the page's strict CSP allows; its
// <style> elements, which the CSP would block, are turned off.

import { CSPProvider } from "@base-ui/react/csp-provider";
import { Toast } from "@base-ui/react/toast";
import { Component, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App.tsx";

/** If the page breaks, it says how to decide without it, rather than going blank. */
class Fallback extends Component<{ readonly children: ReactNode }, { readonly failed: boolean }> {
	override state = { failed: false };

	static getDerivedStateFromError() {
		return { failed: true };
	}

	override render() {
		if (!this.state.failed) return this.props.children;
		return (
			<main className="page">
				<h1>Review</h1>
				<p className="problem" role="alert">
					The review page stopped working. Nothing you chose was recorded. Reload it, or decide in
					your own terminal: <code>shorts-studio post show</code> lists what waits, and the commands
					it names record each decision.
				</p>
			</main>
		);
	}
}

const root = document.getElementById("root");
if (root !== null)
	createRoot(root).render(
		<Fallback>
			<CSPProvider disableStyleElements>
				<Toast.Provider>
					<App />
				</Toast.Provider>
			</CSPProvider>
		</Fallback>,
	);
