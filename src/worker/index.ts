import { RequestEnvelopeSchema, summarizeOutliers } from "../domain/index.ts";

export function validateWorkerRequest(raw: unknown) {
	return RequestEnvelopeSchema.safeParse(raw);
}

export { summarizeOutliers };
