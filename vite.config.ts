import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { createEdgeApi } from "./config/edge-api.mjs";

function edgeApiMiddlewarePlugin(): Plugin {
	const handlers = new Map<string, ReturnType<typeof createEdgeApi>>();

	const attach = (middlewares: {
		use: (
			fn: (
				req: Parameters<ReturnType<typeof createEdgeApi>>[0] & {
					url?: string;
					headers: Record<string, string | string[] | undefined>;
				},
				res: Parameters<ReturnType<typeof createEdgeApi>>[1],
				next: (err?: unknown) => void,
			) => void,
		) => void;
	}) => {
		middlewares.use((req, res, next) => {
			const urlPath = (req.url ?? "/").split("?")[0] ?? "/";
			if (
				urlPath !== "/api/plan" &&
				urlPath !== "/api/suggest" &&
				urlPath !== "/api/dashboard" &&
				!urlPath.startsWith("/api/bridge/study-agent/")
			) {
				next();
				return;
			}
			const hostHeader = String(req.headers.host ?? "127.0.0.1:5173");
			const reqOrigin = `http://${hostHeader}`;
			let handler = handlers.get(reqOrigin);
			if (!handler) {
				handler = createEdgeApi(reqOrigin, process.env.DATAFLOW_HTTPS_ORIGIN);
				handlers.set(reqOrigin, handler);
			}
			void handler(req, res).then((handled) => {
				if (!handled) next();
			}, next);
		});
	};

	return {
		name: "kndataflow-edge-api",
		configureServer(server) {
			attach(server.middlewares);
		},
		configurePreviewServer(server) {
			attach(server.middlewares);
		},
	};
}

export default defineConfig({
	plugins: [react(), tailwindcss(), edgeApiMiddlewarePlugin()],
	assetsInclude: ["**/*.glb"],
	worker: {
		format: "es",
	},
	build: {
		target: "es2022",
		rolldownOptions: {
			output: {
				codeSplitting: {
					groups: [
						{
							name: "vendor-xyflow",
							test: /[\\/]node_modules[\\/](@xyflow|dagre)[\\/]/,
						},
						{
							name: "vendor-recharts",
							test: /[\\/]node_modules[\\/]recharts[\\/]/,
						},
						{
							name: "vendor-three",
							test: /[\\/]node_modules[\\/]three[\\/]/,
						},
						{
							name: "vendor-xlsx",
							test: /[\\/]node_modules[\\/]xlsx[\\/]/,
						},
						{
							name: "vendor-lottie",
							test: /[\\/]node_modules[\\/]lottie-web[\\/]/,
						},
					],
				},
			},
		},
	},
});
