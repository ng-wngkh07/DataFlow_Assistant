import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./workspace/App.tsx";
import "./workspace/styles.css";

const rootEl = document.getElementById("root");
if (rootEl) {
	createRoot(rootEl).render(
		<StrictMode>
			<App />
		</StrictMode>,
	);
}
