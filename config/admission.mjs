// Process-wide limits also apply behind a reverse proxy. Never trust forwarded IP headers.
// Optional shared fixed window across hosts via a trusted Redis REST endpoint.
// Only a bucket name crosses the network. No payloads or client identifiers.
async function sharedQuota(bucket, limit) {
	const endpoint = process.env.DATAFLOW_QUOTA_REST_URL;
	const token = process.env.DATAFLOW_QUOTA_REST_TOKEN;
	if (!endpoint && !token) return true;
	if (!token || !endpoint || new URL(endpoint).protocol !== "https:")
		throw Error("Missing shared quota configuration");
	const response = await fetch(endpoint, {
		method: "POST",
		redirect: "error",
		signal: AbortSignal.timeout(1500),
		headers: {
			"Content-Type": "application/json",
			Authorization: "Bearer " + token,
		},
		body: JSON.stringify([
			"EVAL",
			"local n=redis.call('INCR',KEYS[1]) if n==1 then redis.call('EXPIRE',KEYS[1],60) end return n",
			"1",
			"dataflow:v1:" + bucket,
		]),
	});
	if (!response.ok) throw Error("Shared quota unavailable");
	const { result } = await response.json();
	if (!Number.isSafeInteger(result) || result < 1)
		throw Error("Invalid shared quota");
	return result <= limit;
}
export function admission(handler, limit, concurrency, bucket = "ai") {
	let active = 0;
	const starts = [];
	return async (req, res) => {
		const now = performance.now();
		while (starts.length && starts[0] <= now - 60000) starts.shift();
		if (active >= concurrency || starts.length >= limit) {
			res.writeHead(429, {
				"Content-Type": "application/json",
				"Retry-After": "10",
				Connection: "close",
				"Cache-Control": "no-store",
			});
			res.end(JSON.stringify({ code: "BUSY", retryable: true }));
			return true;
		}
		starts.push(now);
		active++;
		const timer = setTimeout(() => req.destroy(), 30000);
		req.once("end", () => clearTimeout(timer));
		try {
			let permitted;
			try {
				permitted = await sharedQuota(bucket, limit);
			} catch {
				res.writeHead(503, {
					"Content-Type": "application/json",
					"Cache-Control": "no-store",
					Connection: "close",
				});
				res.end(JSON.stringify({ code: "QUOTA_UNAVAILABLE" }));
				return true;
			}
			if (!permitted) {
				res.writeHead(429, {
					"Retry-After": "60",
					"Content-Type": "application/json",
					Connection: "close",
				});
				res.end(JSON.stringify({ code: "BUSY" }));
				return true;
			}
			return await handler(req, res);
		} finally {
			clearTimeout(timer);
			active--;
		}
	};
}

export function validDocument(bytes) {
	let dto;
	try {
		dto = JSON.parse(bytes.toString("utf8"));
	} catch {
		return false;
	}
	if (
		typeof dto?.filename !== "string" ||
		dto.filename.length > 255 ||
		/[\\/\0]/.test(dto.filename) ||
		typeof dto.content_base64 !== "string" ||
		dto.content_base64.length > 34952536 ||
		Object.keys(dto).some(
			(k) => !["filename", "content_base64", "use_ocr"].includes(k),
		) ||
		dto.use_ocr !== true
	)
		return false;
	const prefix = Buffer.from(dto.content_base64.slice(0, 24), "base64");
	const ext = dto.filename.split(".").pop().toLowerCase();
	const signatures = new Map([
		["pdf", "255044462d"],
		["png", "89504e470d0a1a0a"],
		["jpg", "ffd8ff"],
		["jpeg", "ffd8ff"],
	]);
	if (ext === "webp")
		return (
			prefix.toString("ascii", 0, 4) === "RIFF" &&
			prefix.toString("ascii", 8, 12) === "WEBP"
		);
	return (
		signatures.has(ext) &&
		prefix.toString("hex").startsWith(signatures.get(ext))
	);
}
