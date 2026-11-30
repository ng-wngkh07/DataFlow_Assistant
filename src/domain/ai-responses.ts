import { z } from "zod";
import { BusinessOperationSchema } from "./plan.ts";

export const AliasIdSchema = z.string().regex(/^p([1-9]|[1-3]\d|40)$/);

export const AiPlanResponseSchema = z
	.object({
		version: z.literal(1),
		requestId: z.string().min(1).max(64),
		proposalId: z.string().min(1).max(64),
		origin: z.enum(["primary", "fallback", "local_fallback"]),
		suggestions: z.array(
			z
				.object({
					op: BusinessOperationSchema,
					columnAlias: AliasIdSchema,
					reasonCode: z.string().min(1).max(64),
				})
				.strict(),
		),
		clarifications: z.array(z.string().max(128)),
		providerAttempts: z.number().int().nonnegative(),
	})
	.strict();

export const AiSuggestOutlierResponseSchema = z
	.object({
		version: z.literal(1),
		requestId: z.string().min(1).max(64),
		proposalId: z.string().min(1).max(64),
		origin: z.enum(["primary", "fallback", "local_fallback"]),
		recommendedMethod: z.enum(["KEEP", "IQR", "P99", "CUSTOM_REVIEW"]),
		reasonCode: z.string().min(1).max(64),
		providerAttempts: z.number().int().nonnegative(),
	})
	.strict();
