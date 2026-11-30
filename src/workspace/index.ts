import {
	BusinessOperationSchema,
	RequestEnvelopeSchema,
} from "../domain/index.ts";

export const WORKSPACE_VERSION = 1 as const;
export const SUPPORTED_OPS = BusinessOperationSchema.options;
export { RequestEnvelopeSchema };
